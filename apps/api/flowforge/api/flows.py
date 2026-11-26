from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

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
    ValidationResult,
)

router = APIRouter(prefix="/flows", tags=["flows"])
REGISTRY = default_registry()
Session = Annotated[AsyncSession, Depends(get_session)]


async def _require(session: AsyncSession, flow_id: str) -> FlowRow:
    row = await store.get(session, flow_id)
    if row is None:
        raise HTTPException(404, "Flow not found")
    return row


@router.get("")
async def list_flows(session: Session) -> list[FlowSummary]:
    return [FlowSummary.model_validate(r) for r in await store.list_all(session)]


@router.post("", status_code=201)
async def create_flow(doc: FlowDocument, session: Session) -> Flow:
    return Flow.model_validate(await store.create(session, doc))


@router.post("/validate")
async def validate_flow(doc: FlowDocument) -> ValidationResult:
    """Checks a flow, saved or not, and lists what would stop it from running."""
    return ValidationResult(issues=compile_flow(doc, REGISTRY).issues)


@router.get("/{flow_id}")
async def get_flow(flow_id: str, session: Session) -> Flow:
    return Flow.model_validate(await _require(session, flow_id))


@router.put("/{flow_id}")
async def save_flow(flow_id: str, doc: FlowUpdate, session: Session) -> Flow:
    try:
        row = await store.save(session, flow_id, doc)
    except store.VersionConflict:
        raise HTTPException(409, "This flow was changed elsewhere") from None
    if row is None:
        raise HTTPException(404, "Flow not found")
    return Flow.model_validate(row)


@router.delete("/{flow_id}", status_code=204)
async def delete_flow(flow_id: str, session: Session) -> None:
    if not await store.remove(session, flow_id):
        raise HTTPException(404, "Flow not found")


@router.get("/{flow_id}/versions")
async def list_versions(flow_id: str, session: Session) -> list[FlowVersionSummary]:
    await _require(session, flow_id)
    return [FlowVersionSummary.model_validate(r) for r in await store.versions(session, flow_id)]
