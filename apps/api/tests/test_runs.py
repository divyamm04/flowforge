import asyncio
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient

from flowforge.api.runs import follow
from flowforge.db import runs as store
from flowforge.db.models import RunRow
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.fake import FakeProvider
from flowforge.worker import Worker
from tests.conftest import Providers, Sessions, make_worker

LLM = {"provider": "fake", "model": "test"}


def three_nodes(prompt: str = "{{input}}") -> dict[str, Any]:
    node = {"position": {"x": 0, "y": 0}}
    return {
        "name": "Demo",
        "nodes": [
            {**node, "id": "q", "type": "text_input", "config": {"text": "Ada"}},
            {**node, "id": "llm", "type": "llm", "config": {"prompt": prompt, **LLM}},
            {**node, "id": "out", "type": "text_output", "config": {}},
        ],
        "edges": [
            {
                "id": "e1",
                "source": "q",
                "sourcePort": "text",
                "target": "llm",
                "targetPort": "input",
            },
            {
                "id": "e2",
                "source": "llm",
                "sourcePort": "text",
                "target": "out",
                "targetPort": "text",
            },
        ],
    }


async def start(client: AsyncClient, doc: dict[str, Any]) -> str:
    created = await client.post("/api/flows", json=doc)
    assert created.status_code == 201, created.text
    flow = created.json()
    response = await client.post(f"/api/flows/{flow['id']}/runs")
    assert response.status_code == 201, response.text
    run_id: str = response.json()["runId"]
    return run_id


async def events(
    client: AsyncClient, run_id: str, last_id: int | None = None
) -> list[dict[str, Any]]:
    headers = {"Last-Event-ID": str(last_id)} if last_id is not None else {}
    # A run that never finishes fails the test instead of hanging it.
    response = await asyncio.wait_for(
        client.get(f"/api/runs/{run_id}/events", headers=headers), timeout=20
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    # Without no-transform, the Next.js proxy gzips the stream and holds events back.
    assert "no-transform" in response.headers["cache-control"]
    found = []
    for block in response.text.split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        if "data" in lines:
            event = json.loads(lines["data"])
            assert lines["id"] == str(event["seq"])
            found.append(event)
    return found


@pytest.mark.usefixtures("worker")
async def test_a_run_streams_every_event_until_it_finishes(
    client: AsyncClient, providers: Providers
) -> None:
    providers.registry = ProviderRegistry([FakeProvider(["Hello Ada"])])
    run_id = await start(client, three_nodes())
    found = await events(client, run_id)
    assert found[0]["type"] == "run_started"
    assert [e["seq"] for e in found] == list(range(1, len(found) + 1))
    tokens = "".join(e["payload"]["text"] for e in found if e["type"] == "node_token")
    assert tokens == "Hello Ada"
    succeeded = {e["nodeId"] for e in found if e["type"] == "node_succeeded"}
    assert succeeded == {"q", "llm", "out"}
    assert found[-1]["type"] == "run_finished"
    assert found[-1]["payload"]["status"] == "succeeded"


@pytest.mark.usefixtures("worker")
async def test_a_reconnect_gets_only_missed_events(client: AsyncClient) -> None:
    run_id = await start(client, three_nodes())
    everything = await events(client, run_id)
    rest = await events(client, run_id, last_id=3)
    assert rest == everything[3:]


@pytest.mark.usefixtures("worker")
async def test_a_running_run_can_be_cancelled(client: AsyncClient, providers: Providers) -> None:
    slow = FakeProvider([" ".join(["word"] * 200)], token_delay=0.05)
    providers.registry = ProviderRegistry([slow])
    run_id = await start(client, three_nodes())
    await wait_for_status(client, run_id, "running")
    assert (await client.post(f"/api/runs/{run_id}/cancel")).status_code == 202
    found = await events(client, run_id)
    assert found[-1]["type"] == "run_finished"
    assert found[-1]["payload"]["status"] == "cancelled"
    assert (await client.get(f"/api/runs/{run_id}")).json()["status"] == "cancelled"


async def test_a_flow_that_cannot_run_is_refused(client: AsyncClient) -> None:
    doc = three_nodes()
    doc["edges"] = []  # The LLM's input and the output's text are both required.
    created = await client.post("/api/flows", json=doc)
    assert created.status_code == 201, created.text
    flow = created.json()
    response = await client.post(f"/api/flows/{flow['id']}/runs")
    assert response.status_code == 422
    assert response.json()["detail"].startswith("This flow cannot run yet:")


async def test_unknown_flows_and_runs_are_not_found(client: AsyncClient) -> None:
    assert (await client.post("/api/flows/nope/runs")).status_code == 404
    assert (await client.get("/api/runs/nope/events")).status_code == 404
    assert (await client.post("/api/runs/nope/cancel")).status_code == 404
    assert (await client.get("/api/runs/nope")).status_code == 404
    assert (await client.get("/api/flows/nope/runs")).status_code == 404


async def wait_for_status(client: AsyncClient, run_id: str, status: str) -> dict[str, Any]:
    for _ in range(200):
        run: dict[str, Any] = (await client.get(f"/api/runs/{run_id}")).json()
        if run["status"] == status:
            return run
        await asyncio.sleep(0.02)
    raise AssertionError(f"run {run_id} is {run['status']}, not {status}")


async def test_a_run_waits_in_the_queue_until_a_worker_takes_it(
    client: AsyncClient, sessions: Sessions, providers: Providers
) -> None:
    run_id = await start(client, three_nodes())
    await asyncio.sleep(0.1)
    assert (await client.get(f"/api/runs/{run_id}")).json()["status"] == "queued"

    w = make_worker(sessions, providers)
    task = asyncio.create_task(w.run_forever())
    try:
        found = await asyncio.wait_for(events(client, run_id), 5)
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    assert found[-1]["payload"]["status"] == "succeeded"


async def test_a_queued_run_can_be_cancelled_without_a_worker(client: AsyncClient) -> None:
    run_id = await start(client, three_nodes())
    assert (await client.post(f"/api/runs/{run_id}/cancel")).status_code == 202
    found = await events(client, run_id)
    assert [e["type"] for e in found] == ["run_finished"]
    assert found[0]["payload"]["status"] == "cancelled"
    assert (await client.get(f"/api/runs/{run_id}")).json()["status"] == "cancelled"


@pytest.mark.usefixtures("worker")
async def test_finished_runs_are_listed_with_their_totals_and_replay(
    client: AsyncClient, providers: Providers
) -> None:
    providers.registry = ProviderRegistry([FakeProvider(["Hello Ada"])])
    first = await start(client, three_nodes())
    live = await events(client, first)
    flow_id = (await client.get(f"/api/runs/{first}")).json()["flowId"]
    second = (await client.post(f"/api/flows/{flow_id}/runs")).json()["runId"]
    await events(client, second)

    history = (await client.get(f"/api/flows/{flow_id}/runs")).json()
    assert [r["id"] for r in history] == [second, first]
    run = history[1]
    assert run["status"] == "succeeded" and run["flowVersion"] == 1
    assert run["tokensOut"] > 0 and run["durationMs"] is not None
    assert run["startedAt"] and run["finishedAt"]
    assert await events(client, first) == live


async def test_old_runs_are_pruned(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(store, "KEEP_PER_FLOW", 2)
    first = await start(client, three_nodes())
    flow_id = (await client.get(f"/api/runs/{first}")).json()["flowId"]
    for _ in range(3):
        run_id = (await client.post(f"/api/flows/{flow_id}/runs")).json()["runId"]
        await client.post(f"/api/runs/{run_id}/cancel")
    last = (await client.post(f"/api/flows/{flow_id}/runs")).json()["runId"]
    # Queuing a run prunes. Queued runs stay; of the three cancelled, the newest two stay.
    history = (await client.get(f"/api/flows/{flow_id}/runs")).json()
    # Runs queued in the same instant can share a timestamp, so their order is not checked.
    assert sorted(r["status"] for r in history) == ["cancelled", "cancelled", "queued", "queued"]
    assert {first, last} <= {r["id"] for r in history}


async def test_a_run_whose_worker_died_is_ended(
    client: AsyncClient, sessions: Sessions, providers: Providers
) -> None:
    run_id = await start(client, three_nodes())
    async with sessions() as session:
        run = await store.claim(session)
        assert run is not None and run.id == run_id
        run.heartbeat_at = datetime.now(UTC) - timedelta(minutes=5)
        await session.merge(run)
        await session.commit()

    w = make_worker(sessions, providers)
    task = asyncio.create_task(w.run_forever())
    try:
        found = await asyncio.wait_for(events(client, run_id), 5)
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    assert found[-1]["type"] == "run_finished"
    assert found[-1]["payload"]["status"] == "failed"
    run_info = (await client.get(f"/api/runs/{run_id}")).json()
    assert run_info["status"] == "failed"
    assert run_info["error"].startswith("The worker stopped")


async def test_two_workers_never_take_the_same_run(client: AsyncClient, sessions: Sessions) -> None:
    run_id = await start(client, three_nodes())

    async def claim() -> RunRow | None:
        async with sessions() as session:
            return await store.claim(session)

    claimed = [r for r in await asyncio.gather(*(claim() for _ in range(4))) if r]
    assert [r.id for r in claimed] == [run_id]


@pytest.mark.usefixtures("worker")
async def test_deleting_a_flow_mid_run_stops_the_run(
    client: AsyncClient, providers: Providers, worker: Worker
) -> None:
    slow = FakeProvider([" ".join(["word"] * 200)], token_delay=0.05)
    providers.registry = ProviderRegistry([slow])
    run_id = await start(client, three_nodes())
    run = await wait_for_status(client, run_id, "running")
    assert (await client.delete(f"/api/flows/{run['flowId']}")).status_code == 204
    for _ in range(100):
        if not worker.active:
            break
        await asyncio.sleep(0.05)
    assert not worker.active


async def test_followers_get_keepalives_while_waiting(
    client: AsyncClient, sessions: Sessions
) -> None:
    run_id = await start(client, three_nodes())
    seen: list[str | None] = []

    async def watch() -> None:
        async for event in follow(sessions, run_id, keepalive=0.05, poll=0.01):
            seen.append(None if event is None else event.type)

    task = asyncio.create_task(watch())
    await asyncio.sleep(0.15)
    assert None in seen
    await client.post(f"/api/runs/{run_id}/cancel")
    await asyncio.wait_for(task, 2)
    assert seen[-1] == "run_finished"


async def test_a_run_is_cancelled_only_once(sessions: Sessions, providers: Providers) -> None:
    """The cancel flag stays set while a run records its end; cancelling it again then would
    interrupt that write and lose the run's last events."""
    w = make_worker(sessions, providers)
    cancels = 0

    async def records_its_end() -> None:
        nonlocal cancels
        for _ in range(20):  # bounded, so a broken worker fails the test instead of hanging it
            try:
                await asyncio.sleep(0.1)
            except asyncio.CancelledError:
                cancels += 1
                if cancels > 1:
                    raise

    task = asyncio.create_task(records_its_end())
    w.active["r"] = task
    await asyncio.sleep(0)
    for _ in range(3):
        w._cancel("r")
        await asyncio.sleep(0)
    assert cancels == 1 and not task.done()
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
