"""Spending limits: what a run may spend, given its flow's limits, the server's defaults and what
the last 24 hours already used. The engine enforces the resulting Budget as tokens stream."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db.models import SpendRow
from flowforge.engine.scheduler import Budget
from flowforge.schemas import RunLimits, Spending
from flowforge.settings import Settings, settings

DAY = timedelta(hours=24)


async def spending(session: AsyncSession, config: Settings = settings) -> Spending:
    """Runs record their spend when they finish, so runs still going are not counted yet."""
    since = datetime.now(UTC) - DAY
    tokens, cost, runs = (
        await session.execute(
            select(
                func.coalesce(func.sum(SpendRow.tokens), 0),
                func.coalesce(func.sum(SpendRow.cost), 0.0),
                func.count(),
            ).where(SpendRow.created_at >= since)
        )
    ).one()
    return Spending(
        tokens=int(tokens),
        cost=round(float(cost), 4),
        runs=int(runs),
        daily_token_limit=config.daily_token_limit,
        daily_cost_limit=config.daily_cost_limit,
        run_token_limit=config.run_token_limit,
        run_cost_limit=config.run_cost_limit,
    )


def daily_refusal(spent: Spending) -> str | None:
    """Why no new run may start today, if the daily limit is used up."""
    if spent.daily_token_limit is not None and spent.tokens >= spent.daily_token_limit:
        return (
            f"Today's limit of {spent.daily_token_limit:,} tokens is used up. "
            "It frees up as the last 24 hours' runs age out."
        )
    if spent.daily_cost_limit is not None and spent.cost >= spent.daily_cost_limit:
        return (
            f"Today's limit of ₹{spent.daily_cost_limit:g} is used up. "
            "It frees up as the last 24 hours' runs age out."
        )
    return None


def budget_for(limits: RunLimits, spent: Spending) -> Budget:
    """The tighter of the run's limit and what is left of the day's."""
    max_tokens = limits.max_tokens or spent.run_token_limit
    max_cost = limits.max_cost or spent.run_cost_limit
    tokens_message = cost_message = None
    if spent.daily_token_limit is not None:
        left = max(0, spent.daily_token_limit - spent.tokens)
        if max_tokens is None or left < max_tokens:
            max_tokens = left
            tokens_message = f"Stopped at today's limit of {spent.daily_token_limit:,} tokens"
    if spent.daily_cost_limit is not None:
        left_cost = max(0.0, spent.daily_cost_limit - spent.cost)
        if max_cost is None or left_cost < max_cost:
            max_cost = left_cost
            cost_message = f"Stopped at today's limit of ₹{spent.daily_cost_limit:g}"
    return Budget(max_tokens, max_cost, tokens_message, cost_message)
