"""Per-node results of runs, and the node result cache."""

from collections.abc import Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.db.models import CacheRow, NodeResultRow
from flowforge.engine.scheduler import NodeResult
from flowforge.engine.values import preview, size_of

# Bigger values are kept as a preview only. They show in the inspector, but cannot be reused.
MAX_STORED_BYTES = 256_000
TRUNCATED = "__truncated__"


def _fit(values: dict[str, Any]) -> dict[str, Any]:
    fitted: dict[str, Any] = {}
    for port, value in values.items():
        size = size_of(value)
        fitted[port] = (
            value
            if size <= MAX_STORED_BYTES
            else {TRUNCATED: True, "bytes": size, "preview": preview(value)}
        )
    return fitted


def is_complete(values: dict[str, Any]) -> bool:
    """False when some output was too big to store, so it cannot be reused by a re-run."""
    return not any(isinstance(v, dict) and v.get(TRUNCATED) for v in values.values())


async def save(session: AsyncSession, run_id: str, results: Sequence[NodeResult]) -> None:
    for r in results:
        await session.merge(
            NodeResultRow(
                run_id=run_id,
                node_id=r.node_id,
                iteration=-1 if r.iteration is None else r.iteration,
                status=r.status,
                inputs=_fit(r.inputs),
                outputs=_fit(r.outputs),
                error=r.error,
                cached=r.cached,
            )
        )


async def for_node(session: AsyncSession, run_id: str, node_id: str) -> list[NodeResultRow]:
    query = (
        select(NodeResultRow)
        .where(NodeResultRow.run_id == run_id, NodeResultRow.node_id == node_id)
        .order_by(NodeResultRow.iteration)
    )
    return list(await session.scalars(query))


async def top_level(session: AsyncSession, run_id: str) -> dict[str, NodeResultRow]:
    """Results of nodes outside any Loop, by node id."""
    query = select(NodeResultRow).where(
        NodeResultRow.run_id == run_id, NodeResultRow.iteration == -1
    )
    return {r.node_id: r for r in await session.scalars(query)}


class DbCache:
    """The engine's ResultCache, stored in the database so every worker shares it."""

    def __init__(self, sessions: async_sessionmaker[AsyncSession]):
        self.sessions = sessions

    async def get(self, key: str) -> dict[str, Any] | None:
        async with self.sessions() as session:
            row = await session.get(CacheRow, key)
            return dict(row.outputs) if row else None

    async def put(self, key: str, outputs: dict[str, Any]) -> None:
        if not is_complete(_fit(outputs)):
            return  # too big to keep
        async with self.sessions() as session:
            dialect = session.bind.dialect.name if session.bind else "sqlite"
            insert = pg_insert if dialect == "postgresql" else sqlite_insert
            await session.execute(
                insert(CacheRow).values(key=key, outputs=outputs).on_conflict_do_nothing()
            )
            await session.commit()
