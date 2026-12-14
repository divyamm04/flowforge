"""The inspector, replay log, re-runs and the result cache."""

from typing import Any

import pytest
from httpx import AsyncClient

from flowforge.api.runs import REGISTRY
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.fake import FakeProvider
from tests.conftest import Providers
from tests.test_runs import events, start, three_nodes

pytestmark = pytest.mark.usefixtures("worker")


def use(providers: Providers, *replies: str) -> FakeProvider:
    fake = FakeProvider(list(replies) or ["Hello Ada"])
    providers.registry = ProviderRegistry([fake])
    return fake


async def flow_of(client: AsyncClient, run_id: str) -> dict[str, Any]:
    flow_id = (await client.get(f"/api/runs/{run_id}")).json()["flowId"]
    flow: dict[str, Any] = (await client.get(f"/api/flows/{flow_id}")).json()
    return flow


async def save(client: AsyncClient, flow: dict[str, Any], **changes: Any) -> None:
    body = {k: flow[k] for k in ("name", "description", "nodes", "edges", "frames", "viewport")}
    response = await client.put(
        f"/api/flows/{flow['id']}", json={**body, **changes, "expectedVersion": flow["version"]}
    )
    assert response.status_code == 200, response.text


def by_node(found: list[dict[str, Any]], type_: str) -> dict[str, dict[str, Any]]:
    return {e["nodeId"]: e for e in found if e["type"] == type_}


async def test_the_inspector_shows_inputs_outputs_timing_and_usage(
    client: AsyncClient, providers: Providers
) -> None:
    use(providers, "Hello Ada")
    run_id = await start(client, three_nodes("Greet {{input}}"))
    await events(client, run_id)
    found = (await client.get(f"/api/runs/{run_id}/nodes/llm")).json()
    [result] = found["results"]
    assert result["status"] == "succeeded" and result["iteration"] is None
    assert result["inputs"] == {"input": "Ada"}
    assert result["outputs"] == {"text": "Hello Ada"}
    assert found["queuedAt"] <= found["startedAt"] <= found["finishedAt"]
    assert found["tokensOut"] == 2 and found["tokensIn"] > 0


async def test_the_event_log_is_the_stream_in_one_response(client: AsyncClient) -> None:
    run_id = await start(client, three_nodes())
    live = await events(client, run_id)
    log = (await client.get(f"/api/runs/{run_id}/event-log")).json()
    assert log == live


async def test_rerunning_a_node_reuses_upstream_results_and_takes_edits(
    client: AsyncClient, providers: Providers
) -> None:
    fake = use(providers, "first", "second", "third")
    first = await start(client, three_nodes("v1 {{input}}"))
    await events(client, first)
    flow = await flow_of(client, first)
    nodes = [
        {**n, "config": {**n["config"], "prompt": "v2 {{input}}"}} if n["id"] == "llm" else n
        for n in flow["nodes"]
    ]
    await save(client, flow, nodes=nodes)

    response = await client.post(f"/api/runs/{first}/rerun", json={"nodeId": "llm"})
    assert response.status_code == 201, response.text
    rerun = response.json()["runId"]
    found = await events(client, rerun)
    assert by_node(found, "node_cached")["q"]["payload"]["source"] == "previous_run"
    assert by_node(found, "node_succeeded")["llm"]["payload"]["outputs"] == {"text": "second"}
    assert by_node(found, "node_skipped")["out"]["payload"]["reason"] == "not_rerun"
    assert fake.calls[-1][-1].content == "v2 Ada"
    summary = (await client.get(f"/api/runs/{rerun}")).json()
    assert summary["label"] == "Re-ran LLM Prompt"

    with_downstream = await client.post(
        f"/api/runs/{first}/rerun", json={"nodeId": "llm", "downstream": True}
    )
    found = await events(client, with_downstream.json()["runId"])
    assert by_node(found, "node_succeeded")["out"]["payload"]["outputs"] == {"value": "third"}


async def test_a_rerun_needs_a_usable_result_upstream(
    client: AsyncClient, providers: Providers
) -> None:
    providers.registry = ProviderRegistry([])  # the LLM fails: its provider is not set up
    run_id = await start(client, three_nodes())
    await events(client, run_id)
    response = await client.post(f"/api/runs/{run_id}/rerun", json={"nodeId": "out"})
    assert response.status_code == 409
    assert "LLM Prompt has no usable result" in response.json()["detail"]
    missing = await client.post(f"/api/runs/{run_id}/rerun", json={"nodeId": "nope"})
    assert missing.status_code == 404


async def test_cached_nodes_are_not_run_again(client: AsyncClient, providers: Providers) -> None:
    fake = use(providers, "only once")
    doc = three_nodes()
    doc["nodes"][1]["settings"] = {"cache": True}
    first = await start(client, doc)
    await events(client, first)
    flow_id = (await client.get(f"/api/runs/{first}")).json()["flowId"]
    second = (await client.post(f"/api/flows/{flow_id}/runs")).json()["runId"]
    found = await events(client, second)
    assert by_node(found, "node_cached")["llm"]["payload"]["source"] == "cache"
    assert by_node(found, "node_succeeded")["out"]["payload"]["outputs"] == {"value": "only once"}
    assert len(fake.calls) == 1
    result = (await client.get(f"/api/runs/{second}/nodes/llm")).json()["results"][0]
    assert result["cached"] is True


def test_nodes_with_side_effects_are_never_cached() -> None:
    never = {t for t, n in REGISTRY.types.items() if not n.cacheable}
    assert never == {"http_request", "webhook", "vector_upsert"}


async def test_loop_children_keep_a_result_per_item(client: AsyncClient) -> None:
    node = {"position": {"x": 0, "y": 0}}
    doc = {
        "name": "Loop",
        "nodes": [
            {**node, "id": "items", "type": "manual_trigger", "config": {"payload": [1, 2, 3]}},
            {**node, "id": "loop", "type": "loop", "config": {"concurrency": 2}},
            {
                **node,
                "id": "fmt",
                "type": "template",
                "config": {"template": "#{{n}}"},
                "parentId": "loop",
            },
        ],
        "edges": [
            {
                "id": "a",
                "source": "items",
                "sourcePort": "payload",
                "target": "loop",
                "targetPort": "items",
            },
            {"id": "b", "source": "loop", "sourcePort": "item", "target": "fmt", "targetPort": "n"},
            {
                "id": "c",
                "source": "fmt",
                "sourcePort": "text",
                "target": "loop",
                "targetPort": "result",
            },
        ],
    }
    run_id = await start(client, doc)
    await events(client, run_id)
    results = (await client.get(f"/api/runs/{run_id}/nodes/fmt")).json()["results"]
    assert [(r["iteration"], r["outputs"]["text"]) for r in results] == [
        (0, "#1"),
        (1, "#2"),
        (2, "#3"),
    ]
    rerun_child = await client.post(f"/api/runs/{run_id}/rerun", json={"nodeId": "fmt"})
    assert rerun_child.status_code == 422
