from typing import Any

import pytest
from httpx import AsyncClient

from flowforge.db.models import SpendRow
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.fake import FakeProvider
from flowforge.settings import settings
from tests.conftest import Providers, Sessions
from tests.test_runs import events, three_nodes

LONG = " ".join(f"word{i}" for i in range(400))


async def create(client: AsyncClient) -> str:
    response = await client.post("/api/flows", json=three_nodes())
    assert response.status_code == 201, response.text
    flow_id: str = response.json()["id"]
    return flow_id


async def run(client: AsyncClient, flow_id: str) -> tuple[str, list[dict[str, Any]]]:
    response = await client.post(f"/api/flows/{flow_id}/runs")
    assert response.status_code == 201, response.text
    run_id: str = response.json()["runId"]
    return run_id, await events(client, run_id)


async def test_a_flow_keeps_its_limits_across_saves(client: AsyncClient) -> None:
    flow_id = await create(client)
    flow = (await client.get(f"/api/flows/{flow_id}")).json()
    assert flow["limits"] == {"maxTokens": None, "maxCost": None}

    limits = {"maxTokens": 5000, "maxCost": 2.5}
    response = await client.put(f"/api/flows/{flow_id}/limits", json=limits)
    assert response.status_code == 200 and response.json() == limits
    saved = await client.put(
        f"/api/flows/{flow_id}", json={**three_nodes(), "expectedVersion": flow["version"]}
    )
    assert saved.json()["limits"] == limits
    assert (
        await client.put(f"/api/flows/{flow_id}/limits", json={"maxTokens": 0})
    ).status_code == 422
    assert (await client.put("/api/flows/nope/limits", json={})).status_code == 404


@pytest.mark.usefixtures("worker")
async def test_a_run_stops_at_its_flows_limit(client: AsyncClient, providers: Providers) -> None:
    providers.registry = ProviderRegistry([FakeProvider([LONG])])
    flow_id = await create(client)
    await client.put(f"/api/flows/{flow_id}/limits", json={"maxTokens": 60})
    run_id, found = await run(client, flow_id)
    error = "Stopped at this run's limit of 60 tokens"
    assert found[-1]["payload"]["error"] == error
    summary = (await client.get(f"/api/runs/{run_id}")).json()
    assert summary["status"] == "failed" and summary["error"] == error
    assert 50 < summary["tokensIn"] + summary["tokensOut"] <= 62


@pytest.mark.usefixtures("worker")
async def test_the_servers_run_limit_applies_when_a_flow_sets_none(
    client: AsyncClient, providers: Providers, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "run_token_limit", 40)
    providers.registry = ProviderRegistry([FakeProvider([LONG])])
    _, found = await run(client, await create(client))
    assert found[-1]["payload"]["error"] == "Stopped at this run's limit of 40 tokens"


async def spend(sessions: Sessions, tokens: int, cost: float = 0.0) -> None:
    async with sessions() as session:
        session.add(SpendRow(run_id="earlier", tokens=tokens, cost=cost))
        await session.commit()


@pytest.mark.usefixtures("worker")
async def test_the_daily_limit_stops_runs_and_then_refuses_them(
    client: AsyncClient, providers: Providers, sessions: Sessions, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "daily_token_limit", 1000)
    providers.registry = ProviderRegistry([FakeProvider([LONG])])
    flow_id = await create(client)
    await spend(sessions, 950)

    spending = (await client.get("/api/spending")).json()
    assert spending["tokens"] == 950 and spending["runs"] == 1
    assert spending["dailyTokenLimit"] == 1000 and spending["runTokenLimit"] == 100_000

    # 50 tokens are left today, fewer than the run's own limit, so the day's limit stops it.
    _, found = await run(client, flow_id)
    assert found[-1]["payload"]["error"] == "Stopped at today's limit of 1,000 tokens"

    refused = await client.post(f"/api/flows/{flow_id}/runs")
    assert refused.status_code == 429
    assert refused.json()["detail"].startswith("Today's limit of 1,000 tokens is used up.")


async def test_the_daily_cost_limit_refuses_runs(
    client: AsyncClient, sessions: Sessions, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "daily_cost_limit", 10.0)
    flow_id = await create(client)
    await spend(sessions, 0, cost=10.5)
    refused = await client.post(f"/api/flows/{flow_id}/runs")
    assert refused.status_code == 429
    assert refused.json()["detail"].startswith("Today's limit of ₹10 is used up.")


@pytest.mark.usefixtures("worker")
async def test_deleting_a_flow_does_not_hide_what_it_spent(
    client: AsyncClient, providers: Providers
) -> None:
    providers.registry = ProviderRegistry([FakeProvider(["Hello there Ada"])])
    flow_id = await create(client)
    run_id, _ = await run(client, flow_id)
    spent = (await client.get(f"/api/runs/{run_id}")).json()
    tokens = spent["tokensIn"] + spent["tokensOut"]
    assert tokens > 0

    assert (await client.delete(f"/api/flows/{flow_id}")).status_code == 204
    spending = (await client.get("/api/spending")).json()
    assert spending["tokens"] == tokens and spending["runs"] == 1
