"""Runs and their events in the database, shared by the API (which queues runs and streams their
events) and the worker (which claims runs, carries them out and records what happened)."""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db.models import FlowRow, NodeResultRow, RunEventRow, RunRow, SpendRow
from flowforge.schemas import RunEvent

KEEP_PER_FLOW = 50
FINISHED = ("succeeded", "failed", "cancelled")


def _now() -> datetime:
    return datetime.now(UTC)


async def create(
    session: AsyncSession,
    flow: FlowRow,
    snapshot: dict[str, Any],
    *,
    seed: dict[str, Any] | None = None,
    rerun: list[str] | None = None,
    label: str | None = None,
) -> RunRow:
    row = RunRow(
        flow_id=flow.id,
        flow_version=flow.version,
        snapshot=snapshot,
        limits=flow.limits or {},
        seed=seed or {},
        rerun=rerun,
        label=label,
    )
    session.add(row)
    await session.flush()
    await _prune(session, flow.id)
    await session.commit()
    return row


async def _prune(session: AsyncSession, flow_id: str) -> None:
    """Keeps the newest KEEP_PER_FLOW finished runs of a flow; their events go with them."""
    old = (
        select(RunRow.id)
        .where(RunRow.flow_id == flow_id, RunRow.status.in_(FINISHED))
        .order_by(RunRow.created_at.desc())
        .offset(KEEP_PER_FLOW)
    )
    stale = list(await session.scalars(old))
    if stale:
        await session.execute(delete(RunEventRow).where(RunEventRow.run_id.in_(stale)))
        await session.execute(delete(NodeResultRow).where(NodeResultRow.run_id.in_(stale)))
        await session.execute(delete(RunRow).where(RunRow.id.in_(stale)))


async def get(session: AsyncSession, run_id: str) -> RunRow | None:
    return await session.get(RunRow, run_id, populate_existing=True)


async def for_flow(session: AsyncSession, flow_id: str, limit: int = KEEP_PER_FLOW) -> list[RunRow]:
    query = (
        select(RunRow)
        .where(RunRow.flow_id == flow_id)
        .order_by(RunRow.created_at.desc())
        .limit(limit)
    )
    return list(await session.scalars(query))


async def events_after(
    session: AsyncSession, run_id: str, after: int, limit: int = 1000
) -> list[RunEvent]:
    rows = await session.scalars(
        select(RunEventRow)
        .where(RunEventRow.run_id == run_id, RunEventRow.seq > after)
        .order_by(RunEventRow.seq)
        .limit(limit)
    )
    return [
        RunEvent(
            run_id=r.run_id,
            seq=r.seq,
            ts=r.ts,
            type=r.type,
            node_id=r.node_id,
            edge_id=r.edge_id,
            payload=r.payload,
        )
        for r in rows
    ]


async def request_cancel(session: AsyncSession, run_id: str) -> None:
    """A queued run is cancelled here; a running one is cancelled by its worker, which watches
    for the flag."""
    cancelled = await session.execute(
        update(RunRow)
        .where(RunRow.id == run_id, RunRow.status == "queued")
        .values(status="cancelled", finished_at=_now(), duration_ms=0)
    )
    if cancelled.rowcount:  # type: ignore[attr-defined]
        await _finish_event(session, run_id, "cancelled")
    else:
        await session.execute(
            update(RunRow).where(RunRow.id == run_id).values(cancel_requested=True)
        )
    await session.commit()


async def _finish_event(session: AsyncSession, run_id: str, status: str, error: str = "") -> None:
    """Ends a run that its engine could not finish, so followers see it end."""
    last = await session.scalar(
        select(func.max(RunEventRow.seq)).where(RunEventRow.run_id == run_id)
    )
    payload: dict[str, Any] = {"status": status, "durationMs": 0, "tokensIn": 0, "tokensOut": 0}
    if error:
        payload["error"] = error
    session.add(
        RunEventRow(
            run_id=run_id,
            seq=(last or 0) + 1,
            ts=_now().timestamp(),
            type="run_finished",
            payload=payload,
        )
    )


# The worker's side.


async def claim(session: AsyncSession) -> RunRow | None:
    """Takes the oldest queued run. One conditional UPDATE, so two workers never take the same
    run: the loser updates no rows."""
    oldest = (
        select(RunRow.id)
        .where(RunRow.status == "queued")
        .order_by(RunRow.created_at)
        .limit(1)
        .scalar_subquery()
    )
    now = _now()
    claimed = await session.scalar(
        update(RunRow)
        .where(RunRow.id == oldest, RunRow.status == "queued")
        .values(status="running", started_at=now, heartbeat_at=now)
        .returning(RunRow.id)
    )
    await session.commit()
    return None if claimed is None else await get(session, claimed)


async def append(session: AsyncSession, events: Sequence[RunEvent]) -> None:
    session.add_all(
        RunEventRow(
            run_id=e.run_id,
            seq=e.seq,
            ts=e.ts,
            type=e.type,
            node_id=e.node_id,
            edge_id=e.edge_id,
            payload=e.payload,
        )
        for e in events
    )


SPEND_KEPT = timedelta(days=2)


async def finish(
    session: AsyncSession, run_id: str, status: str, summary: dict[str, Any], error: str | None
) -> None:
    tokens = int(summary.get("tokensIn") or 0) + int(summary.get("tokensOut") or 0)
    cost = float(summary.get("cost") or 0.0)
    session.add(SpendRow(run_id=run_id, tokens=tokens, cost=cost))
    # Only the last day counts towards limits; two days leave room for clock differences.
    await session.execute(delete(SpendRow).where(SpendRow.created_at < _now() - SPEND_KEPT))
    await session.execute(
        update(RunRow)
        .where(RunRow.id == run_id)
        .values(
            status=status,
            error=error,
            finished_at=_now(),
            duration_ms=summary.get("durationMs"),
            tokens_in=summary.get("tokensIn") or 0,
            tokens_out=summary.get("tokensOut") or 0,
            cost=summary.get("cost") or 0.0,
        )
    )


async def beat(session: AsyncSession, run_ids: Sequence[str]) -> list[str]:
    """Marks the worker's runs alive and returns those whose cancel was asked for."""
    if not run_ids:
        return []
    await session.execute(update(RunRow).where(RunRow.id.in_(run_ids)).values(heartbeat_at=_now()))
    cancel = await session.scalars(
        select(RunRow.id).where(RunRow.id.in_(run_ids), RunRow.cancel_requested)
    )
    found = list(cancel)
    await session.commit()
    return found


async def fail_stale(session: AsyncSession, stale_after: timedelta) -> list[str]:
    """Ends runs whose worker stopped beating, such as one that was killed mid-run. They are not
    started again: a half-run flow may already have called a webhook or written to a collection."""
    cutoff = _now() - stale_after
    stale = list(
        await session.scalars(
            select(RunRow.id).where(RunRow.status == "running", RunRow.heartbeat_at < cutoff)
        )
    )
    error = "The worker stopped while this run was in progress. Run the flow again."
    for run_id in stale:
        ended = await session.execute(
            update(RunRow)
            .where(RunRow.id == run_id, RunRow.status == "running")
            .values(status="failed", error=error, finished_at=_now())
        )
        if ended.rowcount:  # type: ignore[attr-defined]
            await _finish_event(session, run_id, "failed", error)
    await session.commit()
    return stale
