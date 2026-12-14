"""Flow persistence.

Every save bumps `flows.version`, which guards against lost updates. Only checkpoints are copied
into history: explicit saves, plus at most one autosave per CHECKPOINT_INTERVAL. Otherwise
autosaving every few seconds would push real checkpoints out of the newest N.
"""

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db.models import FlowRow, FlowVersionRow
from flowforge.schemas import FlowDocument, FlowUpdate
from flowforge.settings import settings

CHECKPOINT_INTERVAL = timedelta(minutes=10)


class VersionConflict(Exception):
    pass


def document_fields(doc: FlowDocument) -> dict[str, Any]:
    """The columns of a flow row that hold its document."""
    return doc.model_dump(mode="json", by_alias=True, exclude={"expected_version", "checkpoint"})


async def create(
    session: AsyncSession,
    doc: FlowDocument,
    *,
    owner_id: str | None = None,
    example: bool = False,
    flow_id: str | None = None,
) -> FlowRow:
    row = FlowRow(**document_fields(doc), version=1, owner_id=owner_id, example=example)
    if flow_id:
        row.id = flow_id
    session.add(row)
    await session.flush()
    session.add(FlowVersionRow(flow_id=row.id, version=1, snapshot=document_fields(doc)))
    await session.commit()
    return row


async def list_all(session: AsyncSession) -> list[FlowRow]:
    return list(await session.scalars(select(FlowRow).order_by(FlowRow.updated_at.desc())))


async def list_visible(session: AsyncSession, owner_ids: list[str | None]) -> list[FlowRow]:
    """Flows owned by any of `owner_ids` (None matches flows without an owner), then examples."""
    named = [o for o in owner_ids if o is not None]
    owned: ColumnElement[bool] = FlowRow.owner_id.in_(named)
    if None in owner_ids:
        owned = owned | FlowRow.owner_id.is_(None)
    query = (
        select(FlowRow)
        .where((owned & FlowRow.example.is_(False)) | FlowRow.example.is_(True))
        .order_by(FlowRow.example, FlowRow.updated_at.desc())
    )
    return list(await session.scalars(query))


async def get(session: AsyncSession, flow_id: str) -> FlowRow | None:
    return await session.get(FlowRow, flow_id)


async def save(session: AsyncSession, flow_id: str, doc: FlowUpdate) -> FlowRow | None:
    """Compare-and-swap on version, so two tabs cannot silently overwrite each other."""
    version = doc.expected_version + 1
    updated = await session.scalar(
        update(FlowRow)
        .where(FlowRow.id == flow_id, FlowRow.version == doc.expected_version)
        .values(**document_fields(doc), version=version, updated_at=datetime.now(UTC))
        .returning(FlowRow.id)
    )
    if updated is None:
        await session.rollback()
        if await get(session, flow_id) is None:
            return None
        raise VersionConflict
    if doc.checkpoint or await _checkpoint_due(session, flow_id):
        session.add(FlowVersionRow(flow_id=flow_id, version=version, snapshot=document_fields(doc)))
        await session.flush()
        await _prune(session, flow_id)
    await session.commit()
    return await session.get(FlowRow, flow_id, populate_existing=True)


async def _checkpoint_due(session: AsyncSession, flow_id: str) -> bool:
    latest = await session.scalar(
        select(func.max(FlowVersionRow.created_at)).where(FlowVersionRow.flow_id == flow_id)
    )
    if latest is None:
        return True
    if latest.tzinfo is None:  # SQLite drops the timezone; stored values are UTC
        latest = latest.replace(tzinfo=UTC)
    return bool(datetime.now(UTC) - latest >= CHECKPOINT_INTERVAL)


async def _prune(session: AsyncSession, flow_id: str) -> None:
    oldest_kept = await session.scalar(
        select(FlowVersionRow.version)
        .where(FlowVersionRow.flow_id == flow_id)
        .order_by(FlowVersionRow.version.desc())
        .offset(settings.version_history_limit - 1)
        .limit(1)
    )
    if oldest_kept is not None:
        await session.execute(
            delete(FlowVersionRow).where(
                FlowVersionRow.flow_id == flow_id, FlowVersionRow.version < oldest_kept
            )
        )


async def remove(session: AsyncSession, flow_id: str) -> bool:
    row = await get(session, flow_id)
    if row is None:
        return False
    await session.delete(row)
    await session.commit()
    return True


async def version(session: AsyncSession, flow_id: str, number: int) -> FlowVersionRow | None:
    return await session.get(FlowVersionRow, (flow_id, number))


async def versions(session: AsyncSession, flow_id: str) -> list[FlowVersionRow]:
    return list(
        await session.scalars(
            select(FlowVersionRow)
            .where(FlowVersionRow.flow_id == flow_id)
            .order_by(FlowVersionRow.version.desc())
        )
    )
