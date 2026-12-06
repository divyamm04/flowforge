from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db import flows as store
from flowforge.db.session import get_session
from flowforge.engine.compile import compile_flow
from flowforge.engine.scheduler import EngineOptions
from flowforge.nodes.registry import default_registry
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.configured import configured_providers
from flowforge.runs import Run, runs
from flowforge.schemas import FlowDocument, RunCreated

router = APIRouter(tags=["runs"])
REGISTRY = default_registry()
Session = Annotated[AsyncSession, Depends(get_session)]


def get_providers() -> ProviderRegistry:
    """A dependency, so tests can swap in fake providers."""
    return configured_providers()


Providers = Annotated[ProviderRegistry, Depends(get_providers)]


def _require(run_id: str) -> Run:
    run = runs.get(run_id)
    if run is None:
        raise HTTPException(404, "Run not found. Runs are kept until the API restarts.")
    return run


@router.post("/flows/{flow_id}/runs", status_code=201)
async def start_run(flow_id: str, session: Session, providers: Providers) -> RunCreated:
    """Runs the saved version of a flow. Save first so the run matches the canvas."""
    row = await store.get(session, flow_id)
    if row is None:
        raise HTTPException(404, "Flow not found")
    compiled = compile_flow(FlowDocument.model_validate(row, from_attributes=True), REGISTRY)
    if compiled.flow is None:
        first, more = compiled.issues[0].message, len(compiled.issues) - 1
        extra = f" (and {more} more)" if more else ""
        raise HTTPException(422, f"This flow cannot run yet: {first}{extra}")
    run = runs.start(compiled.flow, flow_id, EngineOptions(registry=REGISTRY, providers=providers))
    return RunCreated(run_id=run.id)


@router.get("/runs/{run_id}/events")
async def run_events(
    run_id: str, last_event_id: Annotated[str | None, Header()] = None
) -> StreamingResponse:
    """Server-sent events: every event so far, then new ones until the run ends. A reconnecting
    EventSource sends Last-Event-ID and gets only what it missed."""
    run = _require(run_id)
    after = int(last_event_id) if last_event_id and last_event_id.isdigit() else 0

    async def stream() -> AsyncIterator[str]:
        async for event in run.follow(after):
            if event is None:
                yield ": keepalive\n\n"
            else:
                yield f"id: {event.seq}\ndata: {event.model_dump_json(by_alias=True)}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        # Proxies must pass each event on at once rather than buffer the response.
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/runs/{run_id}/cancel", status_code=202)
async def cancel_run(run_id: str) -> None:
    _require(run_id)
    runs.cancel(run_id)
