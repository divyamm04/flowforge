"""Deploy as API: per-flow keys, and a public endpoint that runs the flow with them.

    curl -X POST https://<host>/api/v1/flows/<flow id>/run \\
         -H "Authorization: Bearer ff_..." -H "Content-Type: application/json" \\
         -d '{"inputs": {"question": "What is in the document?"}}'

By default the call waits for the run and returns what reached each output node. With
?stream=true it answers with the run's server-sent events instead.
"""

import asyncio
import hashlib
import secrets
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse, Response, StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.api.runs import REGISTRY, follow
from flowforge.auth import CurrentViewer, writable
from flowforge.db import flows as flow_store
from flowforge.db import results as result_store
from flowforge.db import runs as run_store
from flowforge.db.models import ApiKeyRow, FlowRow
from flowforge.db.session import get_session, get_sessions
from flowforge.engine.compile import compile_flow
from flowforge.limits import daily_refusal, spending
from flowforge.ratelimit import check_run_rate
from flowforge.schemas import (
    ApiKey,
    ApiKeyCreated,
    FlowDocument,
    PublicRunRequest,
    PublicRunResult,
)
from flowforge.settings import settings

router = APIRouter(tags=["deploy"])
Session = Annotated[AsyncSession, Depends(get_session)]
Sessions = Annotated[async_sessionmaker[AsyncSession], Depends(get_sessions)]

KEY_PREFIX = "ff_"
OUTPUT_TYPES = {"text_output", "json_output"}
INPUT_FIELDS = {"text_input": "text", "manual_trigger": "payload"}
POLL_SECONDS = 0.2


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


@router.get("/flows/{flow_id}/api-keys")
async def list_keys(flow_id: str, viewer: CurrentViewer, session: Session) -> list[ApiKey]:
    writable(viewer, await flow_store.get(session, flow_id))
    rows = await session.scalars(
        select(ApiKeyRow).where(ApiKeyRow.flow_id == flow_id).order_by(ApiKeyRow.created_at)
    )
    return [ApiKey.model_validate(r, from_attributes=True) for r in rows]


@router.post("/flows/{flow_id}/api-keys", status_code=201)
async def create_key(flow_id: str, viewer: CurrentViewer, session: Session) -> ApiKeyCreated:
    """A new key. It is returned once; only its hash is stored."""
    writable(viewer, await flow_store.get(session, flow_id))
    key = KEY_PREFIX + secrets.token_urlsafe(32)
    row = ApiKeyRow(flow_id=flow_id, prefix=key[:10], hash=_hash(key))
    session.add(row)
    await session.commit()
    return ApiKeyCreated(
        id=row.id, prefix=row.prefix, created_at=row.created_at, last_used_at=None, key=key
    )


@router.delete("/flows/{flow_id}/api-keys/{key_id}", status_code=204)
async def revoke_key(flow_id: str, key_id: str, viewer: CurrentViewer, session: Session) -> None:
    writable(viewer, await flow_store.get(session, flow_id))
    row = await session.get(ApiKeyRow, key_id)
    if row is None or row.flow_id != flow_id:
        raise HTTPException(404, "Key not found")
    await session.delete(row)
    await session.commit()


async def _authorised_flow(session: AsyncSession, flow_id: str, authorization: str) -> FlowRow:
    scheme, _, key = authorization.partition(" ")
    row = await session.scalar(select(ApiKeyRow).where(ApiKeyRow.hash == _hash(key.strip())))
    if scheme.lower() != "bearer" or row is None or row.flow_id != flow_id:
        raise HTTPException(401, "Missing or wrong API key for this flow")
    flow = await flow_store.get(session, flow_id)
    if flow is None:
        raise HTTPException(404, "Flow not found")
    row.last_used_at = datetime.now(UTC)
    await session.commit()
    return flow


def _with_inputs(doc: FlowDocument, inputs: dict[str, Any]) -> FlowDocument:
    """The flow with each named Text Input or Manual Trigger set to the given value."""
    by_id = {n.id: n for n in doc.nodes}
    for node_id, value in inputs.items():
        node = by_id.get(node_id)
        field = INPUT_FIELDS.get(node.type) if node else None
        if node is None or field is None:
            raise HTTPException(
                422, f"{node_id} is not a Text Input or Manual Trigger node of this flow"
            )
        node.config = {
            **node.config,
            field: value if field == "payload" or isinstance(value, str) else str(value),
        }
    return doc


@router.post("/v1/flows/{flow_id}/run", response_model=PublicRunResult)
async def run_deployed(
    flow_id: str,
    body: PublicRunRequest,
    session: Session,
    sessions: Sessions,
    authorization: Annotated[str, Header()] = "",
    stream: bool = False,
) -> Response:
    flow = await _authorised_flow(session, flow_id, authorization)
    doc = _with_inputs(FlowDocument.model_validate(flow, from_attributes=True), body.inputs)
    compiled = compile_flow(doc, REGISTRY)
    if compiled.flow is None:
        raise HTTPException(422, f"This flow cannot run: {compiled.issues[0].message}")
    await check_run_rate(session, flow.owner_id)
    if refusal := daily_refusal(await spending(session)):
        raise HTTPException(429, refusal)
    run = await run_store.create(session, flow, doc.model_dump(mode="json", by_alias=True))

    if stream:

        async def events() -> Any:
            async for event in follow(sessions, run.id):
                if event is not None:
                    yield f"id: {event.seq}\ndata: {event.model_dump_json(by_alias=True)}\n\n"

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
        )

    outputs = {n.id for n in compiled.flow.nodes.values() if n.type.type in OUTPUT_TYPES}
    loop = asyncio.get_running_loop()
    deadline = loop.time() + settings.api_wait_seconds
    while loop.time() < deadline:
        async with sessions() as poll:
            current = await run_store.get(poll, run.id)
            if current is not None and current.status in run_store.FINISHED:
                results = await result_store.top_level(poll, run.id)
                found = {
                    node_id: r.outputs.get("value")
                    for node_id, r in results.items()
                    if node_id in outputs and r.status == "succeeded"
                }
                result = PublicRunResult(
                    run_id=run.id, status=current.status, outputs=found, error=current.error
                )
                return JSONResponse(result.model_dump(mode="json", by_alias=True))
        await asyncio.sleep(POLL_SECONDS)
    # Still running: the caller can follow it with ?stream=true on a new run, or poll the run.
    pending = PublicRunResult(run_id=run.id, status="running")
    return JSONResponse(pending.model_dump(mode="json", by_alias=True), status_code=202)
