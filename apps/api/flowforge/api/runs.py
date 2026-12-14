import asyncio
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.auth import CurrentViewer, Viewer, writable
from flowforge.db import flows as flow_store
from flowforge.db import results as result_store
from flowforge.db import runs as store
from flowforge.db.models import RunRow
from flowforge.db.session import get_session, get_sessions
from flowforge.engine.compile import compile_flow
from flowforge.limits import daily_refusal, spending
from flowforge.nodes.registry import default_registry
from flowforge.ratelimit import check_run_rate
from flowforge.schemas import (
    FlowDocument,
    NodeAttempt,
    NodeInspection,
    NodeLog,
    NodeResult,
    RerunRequest,
    RunCreated,
    RunEvent,
    RunSummary,
    Spending,
)

router = APIRouter(tags=["runs"])
REGISTRY = default_registry()
Session = Annotated[AsyncSession, Depends(get_session)]
Sessions = Annotated[async_sessionmaker[AsyncSession], Depends(get_sessions)]

POLL_SECONDS = 0.1
KEEPALIVE_SECONDS = 15.0


async def _require(session: AsyncSession, run_id: str, viewer: Viewer) -> RunRow:
    """The run, if the viewer owns its flow. Others get 404, as if it did not exist."""
    run = await store.get(session, run_id)
    flow = await flow_store.get(session, run.flow_id) if run else None
    if run is None or flow is None or not viewer.owns(flow):
        raise HTTPException(404, "Run not found")
    return run


@router.post("/flows/{flow_id}/runs", status_code=201)
async def start_run(flow_id: str, viewer: CurrentViewer, session: Session) -> RunCreated:
    """Queues the saved version of a flow for a worker. Save first so the run matches the canvas."""
    row = writable(viewer, await flow_store.get(session, flow_id))
    await check_run_rate(session, row.owner_id)
    doc = FlowDocument.model_validate(row, from_attributes=True)
    compiled = compile_flow(doc, REGISTRY)
    if compiled.flow is None:
        first, more = compiled.issues[0].message, len(compiled.issues) - 1
        extra = f" (and {more} more)" if more else ""
        raise HTTPException(422, f"This flow cannot run yet: {first}{extra}")
    if refusal := daily_refusal(await spending(session)):
        raise HTTPException(429, refusal)
    run = await store.create(session, row, doc.model_dump(mode="json", by_alias=True))
    return RunCreated(run_id=run.id)


@router.get("/flows/{flow_id}/runs")
async def list_runs(flow_id: str, viewer: CurrentViewer, session: Session) -> list[RunSummary]:
    """The flow's recent runs, newest first."""
    writable(viewer, await flow_store.get(session, flow_id))
    return [
        RunSummary.model_validate(r, from_attributes=True)
        for r in await store.for_flow(session, flow_id)
    ]


@router.get("/spending")
async def get_spending(session: Session) -> Spending:
    """Tokens and rupees spent by runs in the last 24 hours, and the limits that apply."""
    return await spending(session)


@router.get("/runs/{run_id}")
async def get_run(run_id: str, viewer: CurrentViewer, session: Session) -> RunSummary:
    run = await _require(session, run_id, viewer)
    return RunSummary.model_validate(run, from_attributes=True)


async def follow(
    sessions: async_sessionmaker[AsyncSession],
    run_id: str,
    after: int = 0,
    keepalive: float = KEEPALIVE_SECONDS,
    poll: float = POLL_SECONDS,
) -> AsyncIterator[RunEvent | None]:
    """Yields the run's events after seq `after`, then new ones as the worker records them, until
    run_finished. Yields None when nothing happened for `keepalive` seconds."""
    quiet = 0.0
    while True:
        async with sessions() as session:
            found = await store.events_after(session, run_id, after)
        for event in found:
            yield event
            after = event.seq
            if event.type == "run_finished":
                return
        if found:
            quiet = 0.0
            continue
        await asyncio.sleep(poll)
        quiet += poll
        if quiet >= keepalive:
            quiet = 0.0
            yield None


@router.get("/runs/{run_id}/events")
async def run_events(
    run_id: str,
    viewer: CurrentViewer,
    session: Session,
    sessions: Sessions,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """Server-sent events: every event so far, then new ones until the run ends. A reconnecting
    EventSource sends Last-Event-ID and gets only what it missed. A finished run replays."""
    await _require(session, run_id, viewer)
    after = int(last_event_id) if last_event_id and last_event_id.isdigit() else 0

    async def stream() -> AsyncIterator[str]:
        async for event in follow(sessions, run_id, after):
            if event is None:
                yield ": keepalive\n\n"
            else:
                yield f"id: {event.seq}\ndata: {event.model_dump_json(by_alias=True)}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        # Proxies must pass each event on at once rather than buffer the response. no-transform
        # stops compression in between (such as the Next.js /api proxy, which gzips by default):
        # a gzip stream holds events back until enough bytes pile up, so a long LLM run would
        # show nothing in the browser until it ended.
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@router.post("/runs/{run_id}/cancel", status_code=202)
async def cancel_run(run_id: str, viewer: CurrentViewer, session: Session) -> None:
    run = await _require(session, run_id, viewer)
    if run.status in ("queued", "running"):
        await store.request_cancel(session, run_id)


async def _all_events(session: AsyncSession, run_id: str) -> list[RunEvent]:
    events: list[RunEvent] = []
    while batch := await store.events_after(session, run_id, events[-1].seq if events else 0):
        events.extend(batch)
    return events


@router.get("/runs/{run_id}/event-log")
async def event_log(run_id: str, viewer: CurrentViewer, session: Session) -> list[RunEvent]:
    """Every event of a run at once, for the replay timeline."""
    await _require(session, run_id, viewer)
    return await _all_events(session, run_id)


def _num(value: object) -> float:
    return float(value) if isinstance(value, int | float) else 0.0


@router.get("/runs/{run_id}/nodes/{node_id}")
async def inspect_node(
    run_id: str, node_id: str, viewer: CurrentViewer, session: Session
) -> NodeInspection:
    """What one node received and produced in a run, with its logs, timing, retries and usage."""
    await _require(session, run_id, viewer)
    rows = await result_store.for_node(session, run_id, node_id)
    events = [e for e in await _all_events(session, run_id) if e.node_id == node_id]
    first = {e.type: e.ts for e in reversed(events)}
    finished = [e.ts for e in events if e.type in ("node_succeeded", "node_failed", "node_cached")]
    succeeded = [e.payload for e in events if e.type == "node_succeeded"]
    return NodeInspection(
        node_id=node_id,
        results=[
            NodeResult(
                iteration=None if r.iteration < 0 else r.iteration,
                status=r.status,
                inputs=r.inputs,
                outputs=r.outputs,
                error=r.error,
                cached=r.cached,
            )
            for r in rows
        ],
        logs=[
            NodeLog(
                ts=e.ts,
                level=str(e.payload.get("level", "info")),
                message=str(e.payload.get("message", "")),
                iteration=_iteration(e),
            )
            for e in events
            if e.type == "node_log"
        ],
        retries=[
            NodeAttempt(
                attempt=int(_num(e.payload.get("attempt"))),
                error=str(e.payload.get("error", "")),
                delay_seconds=_num(e.payload.get("delaySeconds")),
            )
            for e in events
            if e.type == "node_retrying"
        ],
        queued_at=first.get("node_queued"),
        started_at=first.get("node_started"),
        finished_at=max(finished) if finished else None,
        tokens_in=int(sum(_num(p.get("tokensIn")) for p in succeeded)),
        tokens_out=int(sum(_num(p.get("tokensOut")) for p in succeeded)),
        cost=sum(_num(p.get("cost")) for p in succeeded),
    )


def _iteration(event: RunEvent) -> int | None:
    value = event.payload.get("iteration")
    return value if isinstance(value, int) else None


def _reachable(start: set[str], edges: dict[str, set[str]]) -> set[str]:
    seen: set[str] = set()
    stack = list(start)
    while stack:
        for nxt in edges.get(stack.pop(), set()):
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    return seen


@router.post("/runs/{run_id}/rerun", status_code=201)
async def rerun_node(
    run_id: str, body: RerunRequest, viewer: CurrentViewer, session: Session
) -> RunCreated:
    """Runs one node again, with its inputs taken from this run's results, on the flow as it is
    saved now (so an edited prompt takes effect). With downstream, everything after it runs too."""
    source = await _require(session, run_id, viewer)
    row = await flow_store.get(session, source.flow_id)
    if row is None:
        raise HTTPException(404, "Flow not found")
    doc = FlowDocument.model_validate(row, from_attributes=True)
    compiled = compile_flow(doc, REGISTRY)
    if compiled.flow is None:
        raise HTTPException(422, f"This flow cannot run yet: {compiled.issues[0].message}")
    target = compiled.flow.nodes.get(body.node_id)
    if target is None:
        raise HTTPException(404, "That node is not in the saved flow")
    if target.scope is not None:
        raise HTTPException(422, "Re-run the Loop that contains this node")
    top = {n.id for n in compiled.flow.nodes.values() if n.scope is None}
    after: dict[str, set[str]] = {}
    before: dict[str, set[str]] = {}
    for e in compiled.flow.edges:
        if not e.inner and e.source in top and e.target in top:
            after.setdefault(e.source, set()).add(e.target)
            before.setdefault(e.target, set()).add(e.source)
    rerun = {target.id} | (_reachable({target.id}, after) if body.downstream else set())
    needed = _reachable(rerun, before) - rerun
    previous = await result_store.top_level(session, run_id)
    seed: dict[str, Any] = {}
    for node_id in sorted(needed):
        found = previous.get(node_id)
        if (
            found is None
            or found.status != "succeeded"
            or not result_store.is_complete(found.outputs)
        ):
            label = compiled.flow.nodes[node_id].label
            raise HTTPException(
                409, f"{label} has no usable result in that run, so run the whole flow instead"
            )
        seed[node_id] = found.outputs
    await check_run_rate(session, row.owner_id)
    if refusal := daily_refusal(await spending(session)):
        raise HTTPException(429, refusal)
    label = f"Re-ran {target.label}" + (" and what follows" if body.downstream else "")
    run = await store.create(
        session,
        row,
        doc.model_dump(mode="json", by_alias=True),
        seed=seed,
        rerun=sorted(rerun),
        label=label,
    )
    return RunCreated(run_id=run.id)
