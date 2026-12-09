import asyncio
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.db import flows as flow_store
from flowforge.db import runs as store
from flowforge.db.models import RunRow
from flowforge.db.session import get_session, get_sessions
from flowforge.engine.compile import compile_flow
from flowforge.limits import daily_refusal, spending
from flowforge.nodes.registry import default_registry
from flowforge.schemas import FlowDocument, RunCreated, RunEvent, RunSummary, Spending

router = APIRouter(tags=["runs"])
REGISTRY = default_registry()
Session = Annotated[AsyncSession, Depends(get_session)]
Sessions = Annotated[async_sessionmaker[AsyncSession], Depends(get_sessions)]

POLL_SECONDS = 0.1
KEEPALIVE_SECONDS = 15.0


async def _require(session: AsyncSession, run_id: str) -> RunRow:
    run = await store.get(session, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    return run


@router.post("/flows/{flow_id}/runs", status_code=201)
async def start_run(flow_id: str, session: Session) -> RunCreated:
    """Queues the saved version of a flow for a worker. Save first so the run matches the canvas."""
    row = await flow_store.get(session, flow_id)
    if row is None:
        raise HTTPException(404, "Flow not found")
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
async def list_runs(flow_id: str, session: Session) -> list[RunSummary]:
    """The flow's recent runs, newest first."""
    if await flow_store.get(session, flow_id) is None:
        raise HTTPException(404, "Flow not found")
    return [
        RunSummary.model_validate(r, from_attributes=True)
        for r in await store.for_flow(session, flow_id)
    ]


@router.get("/spending")
async def get_spending(session: Session) -> Spending:
    """Tokens and rupees spent by runs in the last 24 hours, and the limits that apply."""
    return await spending(session)


@router.get("/runs/{run_id}")
async def get_run(run_id: str, session: Session) -> RunSummary:
    return RunSummary.model_validate(await _require(session, run_id), from_attributes=True)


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
    session: Session,
    sessions: Sessions,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """Server-sent events: every event so far, then new ones until the run ends. A reconnecting
    EventSource sends Last-Event-ID and gets only what it missed. A finished run replays."""
    await _require(session, run_id)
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
async def cancel_run(run_id: str, session: Session) -> None:
    run = await _require(session, run_id)
    if run.status in ("queued", "running"):
        await store.request_cancel(session, run_id)
