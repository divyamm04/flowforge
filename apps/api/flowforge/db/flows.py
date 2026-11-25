"""Flow persistence. Every save appends a version; only the newest N are kept."""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db.models import FlowRow, FlowVersionRow
from flowforge.schemas import FlowDocument, FlowUpdate
from flowforge.settings import settings


class VersionConflict(Exception):
    pass


def _document(doc: FlowDocument) -> dict[str, Any]:
    return doc.model_dump(mode="json", by_alias=True, exclude={"expected_version"})


async def create(session: AsyncSession, doc: FlowDocument) -> FlowRow:
    row = FlowRow(**_document(doc), version=1)
    session.add(row)
    await session.flush()
    session.add(FlowVersionRow(flow_id=row.id, version=1, snapshot=_document(doc)))
    await session.commit()
    return row


async def list_all(session: AsyncSession) -> list[FlowRow]:
    return list(await session.scalars(select(FlowRow).order_by(FlowRow.updated_at.desc())))


async def get(session: AsyncSession, flow_id: str) -> FlowRow | None:
    return await session.get(FlowRow, flow_id)


async def save(session: AsyncSession, flow_id: str, doc: FlowUpdate) -> FlowRow | None:
    """Compare-and-swap on version, so two tabs cannot silently overwrite each other."""
    version = doc.expected_version + 1
    updated = await session.scalar(
        update(FlowRow)
        .where(FlowRow.id == flow_id, FlowRow.version == doc.expected_version)
        .values(**_document(doc), version=version, updated_at=datetime.now(UTC))
        .returning(FlowRow.id)
    )
    if updated is None:
        await session.rollback()
        if await get(session, flow_id) is None:
            return None
        raise VersionConflict
    session.add(FlowVersionRow(flow_id=flow_id, version=version, snapshot=_document(doc)))
    await session.execute(
        delete(FlowVersionRow).where(
            FlowVersionRow.flow_id == flow_id,
            FlowVersionRow.version <= version - settings.version_history_limit,
        )
    )
    await session.commit()
    return await session.get(FlowRow, flow_id, populate_existing=True)


async def remove(session: AsyncSession, flow_id: str) -> bool:
    row = await get(session, flow_id)
    if row is None:
        return False
    await session.delete(row)
    await session.commit()
    return True


async def versions(session: AsyncSession, flow_id: str) -> list[FlowVersionRow]:
    return list(
        await session.scalars(
            select(FlowVersionRow)
            .where(FlowVersionRow.flow_id == flow_id)
            .order_by(FlowVersionRow.version.desc())
        )
    )
