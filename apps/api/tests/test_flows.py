import asyncio
from typing import Any

from httpx import AsyncClient

NODE = {"id": "a", "type": "text_input", "position": {"x": 0, "y": 0}, "config": {"text": "hi"}}


async def create(client: AsyncClient, **extra: Any) -> dict[str, Any]:
    response = await client.post("/api/flows", json={"name": "Demo", **extra})
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


async def test_round_trip(client: AsyncClient) -> None:
    flow = await create(client, nodes=[NODE])
    loaded = (await client.get(f"/api/flows/{flow['id']}")).json()
    assert loaded == flow
    assert loaded["nodes"] == [NODE]
    assert loaded["createdAt"].endswith("Z")


async def test_stale_save_conflicts(client: AsyncClient) -> None:
    flow = await create(client)
    url = f"/api/flows/{flow['id']}"
    body = {"name": "Renamed", "expectedVersion": 1}
    assert (await client.put(url, json=body)).json()["version"] == 2
    assert (await client.put(url, json=body)).status_code == 409


async def test_concurrent_saves_have_one_winner(client: AsyncClient) -> None:
    flow = await create(client)
    url = f"/api/flows/{flow['id']}"
    responses = await asyncio.gather(
        *(client.put(url, json={"name": f"n{i}", "expectedVersion": 1}) for i in range(5))
    )
    assert sorted(r.status_code for r in responses) == [200, 409, 409, 409, 409]


async def test_history_keeps_newest_twenty(client: AsyncClient) -> None:
    flow = await create(client)
    url = f"/api/flows/{flow['id']}"
    for version in range(1, 25):
        await client.put(url, json={"name": "x", "expectedVersion": version})
    kept = [v["version"] for v in (await client.get(f"{url}/versions")).json()]
    assert kept == list(range(25, 5, -1))


async def test_dangling_edge_rejected(client: AsyncClient) -> None:
    edge = {"id": "e", "source": "a", "sourcePort": "text", "target": "gone", "targetPort": "text"}
    response = await client.post("/api/flows", json={"name": "x", "nodes": [NODE], "edges": [edge]})
    assert response.status_code == 422


async def test_deleted_flow_is_gone(client: AsyncClient) -> None:
    flow = await create(client)
    url = f"/api/flows/{flow['id']}"
    assert (await client.delete(url)).status_code == 204
    assert (await client.get(url)).status_code == 404
    assert (await client.put(url, json={"name": "x", "expectedVersion": 1})).status_code == 404
    assert (await client.get("/api/flows")).json() == []
