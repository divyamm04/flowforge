import asyncio
import json
from typing import Any

from httpx import AsyncClient

from flowforge.main import app
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.configured import get_providers
from flowforge.providers.fake import FakeProvider
from flowforge.runs import Run, runs
from flowforge.schemas import RunEvent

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


def use_provider(provider: FakeProvider) -> None:
    app.dependency_overrides[get_providers] = lambda: ProviderRegistry([provider])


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
    response = await client.get(f"/api/runs/{run_id}/events", headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    found = []
    for block in response.text.split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        if "data" in lines:
            event = json.loads(lines["data"])
            assert lines["id"] == str(event["seq"])
            found.append(event)
    return found


async def test_a_run_streams_every_event_until_it_finishes(client: AsyncClient) -> None:
    use_provider(FakeProvider(["Hello Ada"]))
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


async def test_a_reconnect_gets_only_missed_events(client: AsyncClient) -> None:
    use_provider(FakeProvider())
    run_id = await start(client, three_nodes())
    everything = await events(client, run_id)
    rest = await events(client, run_id, last_id=3)
    assert rest == everything[3:]


async def test_a_run_can_be_cancelled(client: AsyncClient) -> None:
    use_provider(FakeProvider([" ".join(["word"] * 200)], token_delay=0.05))
    run_id = await start(client, three_nodes())
    await asyncio.sleep(0.1)
    assert (await client.post(f"/api/runs/{run_id}/cancel")).status_code == 202
    found = await events(client, run_id)
    assert found[-1]["type"] == "run_finished"
    assert found[-1]["payload"]["status"] == "cancelled"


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


async def test_followers_wait_for_new_events_and_get_keepalives() -> None:
    run = Run("r", "f")
    seen: list[str | None] = []

    async def follow() -> None:
        async for event in run.follow(keepalive=0.02):
            seen.append(None if event is None else event.type)

    task = asyncio.create_task(follow())
    await asyncio.sleep(0.05)
    assert None in seen and "run_started" not in seen

    await run.record(RunEvent(run_id="r", seq=1, ts=0, type="run_started"))
    run.finish()
    await asyncio.wait_for(task, 1)
    assert seen[-1] == "run_started"


def teardown_module() -> None:
    assert all(r.done for r in runs._runs.values())
