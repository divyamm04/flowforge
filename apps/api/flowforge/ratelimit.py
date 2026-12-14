"""How many runs an owner may start per minute. Counted from the runs table, so it holds across
API processes without a separate store."""

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db.models import FlowRow, RunRow
from flowforge.settings import settings

WINDOW = timedelta(minutes=1)


async def check_run_rate(session: AsyncSession, owner_id: str | None) -> None:
    """Raises 429 when the owner started `runs_per_minute` runs in the last minute."""
    since = datetime.now(UTC) - WINDOW
    owned = FlowRow.owner_id.is_(None) if owner_id is None else FlowRow.owner_id == owner_id
    started = await session.scalar(
        select(func.count(RunRow.id))
        .join(FlowRow, FlowRow.id == RunRow.flow_id)
        .where(owned, RunRow.created_at >= since)
    )
    limit = settings.runs_per_minute
    if (started or 0) >= limit:
        raise HTTPException(
            429,
            f"Too many runs: up to {limit} a minute. Try again in a moment.",
            headers={"Retry-After": "60"},
        )
