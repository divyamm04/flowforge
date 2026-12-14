from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.auth import LOCAL_USER, CurrentViewer, Viewer, readable, writable
from flowforge.db import flows as store
from flowforge.db.models import FlowRow
from flowforge.db.session import get_session
from flowforge.engine.compile import compile_flow
from flowforge.nodes.registry import default_registry
from flowforge.schemas import (
    Flow,
    FlowDocument,
    FlowSummary,
    FlowUpdate,
    FlowVersionSummary,
    RunLimits,
    ValidationResult,
)

router = APIRouter(prefix="/flows", tags=["flows"])
REGISTRY = default_registry()
Session = Annotated[AsyncSession, Depends(get_session)]


def to_flow(row: FlowRow, viewer: Viewer) -> Flow:
    flow = Flow.model_validate(row)
    flow.can_edit = viewer.owns(row)
    return flow


def _owners(viewer: Viewer) -> list[str | None]:
    if viewer.user_id is None:
        return []
    # In local mode, flows from before accounts (no owner) are the local user's too.
    return [viewer.user_id, None] if viewer.user_id == LOCAL_USER else [viewer.user_id]


@router.get("")
async def list_flows(viewer: CurrentViewer, session: Session) -> list[FlowSummary]:
    """The viewer's own flows, newest first, then the read-only examples."""
    rows = await store.list_visible(session, _owners(viewer))
    return [FlowSummary.model_validate(r) for r in rows]


@router.post("", status_code=201)
async def create_flow(doc: FlowDocument, viewer: CurrentViewer, session: Session) -> Flow:
    row = await store.create(session, doc, owner_id=viewer.require_user())
    return to_flow(row, viewer)


@router.post("/validate")
async def validate_flow(doc: FlowDocument) -> ValidationResult:
    """Checks a flow, saved or not, and lists what would stop it from running."""
    return ValidationResult(issues=compile_flow(doc, REGISTRY).issues)


@router.get("/{flow_id}")
async def get_flow(flow_id: str, viewer: CurrentViewer, session: Session) -> Flow:
    return to_flow(readable(viewer, await store.get(session, flow_id)), viewer)


@router.post("/{flow_id}/copy", status_code=201)
async def copy_flow(flow_id: str, viewer: CurrentViewer, session: Session) -> Flow:
    """A copy of a flow the viewer can see (such as an example) that the viewer owns."""
    owner = viewer.require_user()
    source = readable(viewer, await store.get(session, flow_id))
    doc = FlowDocument.model_validate(source, from_attributes=True)
    name = source.name.removeprefix("Example: ")
    doc.name = f"{name} (copy)" if not source.example else name
    row = await store.create(session, doc, owner_id=owner)
    row.limits = source.limits
    await session.commit()
    return to_flow(row, viewer)


@router.put("/{flow_id}")
async def save_flow(flow_id: str, doc: FlowUpdate, viewer: CurrentViewer, session: Session) -> Flow:
    writable(viewer, await store.get(session, flow_id))
    try:
        row = await store.save(session, flow_id, doc)
    except store.VersionConflict:
        raise HTTPException(409, "This flow was changed elsewhere") from None
    if row is None:
        raise HTTPException(404, "Flow not found")
    return to_flow(row, viewer)


@router.put("/{flow_id}/limits")
async def set_limits(
    flow_id: str, limits: RunLimits, viewer: CurrentViewer, session: Session
) -> RunLimits:
    """Sets the flow's own per-run limits. They are not part of the canvas, so saving the flow
    and its version history leave them alone."""
    row = writable(viewer, await store.get(session, flow_id))
    row.limits = limits.model_dump(mode="json", by_alias=True)
    await session.commit()
    return limits


@router.delete("/{flow_id}", status_code=204)
async def delete_flow(flow_id: str, viewer: CurrentViewer, session: Session) -> None:
    writable(viewer, await store.get(session, flow_id))
    await store.remove(session, flow_id)


@router.get("/{flow_id}/versions")
async def list_versions(
    flow_id: str, viewer: CurrentViewer, session: Session
) -> list[FlowVersionSummary]:
    writable(viewer, await store.get(session, flow_id))
    return [FlowVersionSummary.model_validate(r) for r in await store.versions(session, flow_id)]


@router.get("/{flow_id}/versions/{number}")
async def get_version(
    flow_id: str, number: int, viewer: CurrentViewer, session: Session
) -> FlowDocument:
    """The flow as it was saved at a checkpoint, to restore it."""
    writable(viewer, await store.get(session, flow_id))
    found = await store.version(session, flow_id, number)
    if found is None:
        raise HTTPException(404, "That version is no longer kept")
    return FlowDocument.model_validate(found.snapshot)
