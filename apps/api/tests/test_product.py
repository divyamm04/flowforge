"""Templates, examples, versions, Deploy as API, rate limits and sign-in."""

from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from pydantic import SecretStr

from flowforge.api import auth as auth_api
from flowforge.auth import SESSION_COOKIE, session_value
from flowforge.engine.compile import compile_flow
from flowforge.examples import seed_examples
from flowforge.nodes.registry import default_registry
from flowforge.settings import settings
from flowforge.templates import TEMPLATES
from tests.conftest import Sessions

NODE = {"position": {"x": 0, "y": 0}}
ECHO_FLOW = {
    "name": "Echo",
    "nodes": [
        {**NODE, "id": "question", "type": "text_input", "config": {"text": "default"}},
        {**NODE, "id": "answer", "type": "template", "config": {"template": "You said {{q}}"}},
        {**NODE, "id": "out", "type": "text_output", "config": {}},
    ],
    "edges": [
        {
            "id": "a",
            "source": "question",
            "sourcePort": "text",
            "target": "answer",
            "targetPort": "q",
        },
        {
            "id": "b",
            "source": "answer",
            "sourcePort": "text",
            "target": "out",
            "targetPort": "text",
        },
    ],
}


async def create(client: AsyncClient, doc: dict[str, Any] = ECHO_FLOW) -> dict[str, Any]:
    response = await client.post("/api/flows", json=doc)
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


@pytest.mark.parametrize("template", TEMPLATES, ids=lambda t: t.id)
def test_every_template_compiles(template: Any) -> None:
    assert compile_flow(template.document(), default_registry()).issues == []


async def test_a_template_becomes_a_new_flow(client: AsyncClient) -> None:
    listed = (await client.get("/api/templates")).json()
    assert [t["id"] for t in listed] == [t.id for t in TEMPLATES]
    stress = next(t for t in listed if t["id"] == "stress-test")
    assert stress["nodeCount"] == 100
    flow = (await client.post("/api/templates/support-triage")).json()
    assert flow["name"] == "Support Triage" and flow["canEdit"] is True
    assert (await client.post("/api/templates/nope")).status_code == 404


async def test_examples_are_read_only_and_can_be_copied(
    client: AsyncClient, sessions: Sessions
) -> None:
    async with sessions() as session:
        assert await seed_examples(session) == 4
        assert await seed_examples(session) == 0  # idempotent
        # A later start with another provider set up brings the examples up to date.
        assert (
            await seed_examples(session, {"provider": "gemini", "model": "gemini-2.5-flash"}) == 0
        )
    listed = (await client.get("/api/flows")).json()
    assert sum(f["example"] for f in listed) == 4
    example = (await client.get("/api/flows/example-support-triage")).json()
    assert example["canEdit"] is False
    assert {n["config"].get("provider") for n in example["nodes"]} >= {"gemini"}
    body = {"name": "x", "expectedVersion": 1}
    refused = await client.put("/api/flows/example-support-triage", json=body)
    assert refused.status_code == 403 and "Make a copy" in refused.json()["detail"]
    assert (await client.post("/api/flows/example-support-triage/runs")).status_code == 403
    assert (await client.delete("/api/flows/example-support-triage")).status_code == 403
    copy = (await client.post("/api/flows/example-support-triage/copy")).json()
    assert copy["name"] == "Support Triage" and copy["canEdit"] is True and not copy["example"]


async def test_a_saved_version_can_be_fetched_to_restore_it(client: AsyncClient) -> None:
    flow = await create(client)
    url = f"/api/flows/{flow['id']}"
    await client.put(url, json={"name": "Renamed", "expectedVersion": 1, "checkpoint": True})
    first = (await client.get(f"{url}/versions/1")).json()
    assert first["name"] == "Echo" and len(first["nodes"]) == 3
    assert (await client.get(f"{url}/versions/99")).status_code == 404


@pytest.mark.usefixtures("worker")
async def test_a_deployed_flow_runs_with_an_api_key(client: AsyncClient) -> None:
    flow = await create(client)
    created = (await client.post(f"/api/flows/{flow['id']}/api-keys")).json()
    key = created["key"]
    assert key.startswith("ff_") and created["prefix"] == key[:10]
    listed = (await client.get(f"/api/flows/{flow['id']}/api-keys")).json()
    assert listed[0]["id"] == created["id"] and "key" not in listed[0]

    url = f"/api/v1/flows/{flow['id']}/run"
    auth = {"Authorization": f"Bearer {key}"}
    response = await client.post(url, json={"inputs": {"question": "hello"}}, headers=auth)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == "succeeded"
    assert result["outputs"] == {"out": "You said hello"}

    streamed = await client.post(f"{url}?stream=true", json={}, headers=auth)
    assert streamed.headers["content-type"].startswith("text/event-stream")
    assert '"run_finished"' in streamed.text

    bad_input = await client.post(url, json={"inputs": {"out": "x"}}, headers=auth)
    assert bad_input.status_code == 422
    wrong = await client.post(url, json={}, headers={"Authorization": "Bearer ff_wrong"})
    assert wrong.status_code == 401

    await client.delete(f"/api/flows/{flow['id']}/api-keys/{created['id']}")
    assert (await client.post(url, json={}, headers=auth)).status_code == 401


async def test_run_creation_is_rate_limited(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "runs_per_minute", 2)
    flow = await create(client)
    url = f"/api/flows/{flow['id']}/runs"
    assert [(await client.post(url)).status_code for _ in range(3)] == [201, 201, 429]
    limited = await client.post(url)
    assert limited.headers["retry-after"] == "60"
    assert "up to 2 a minute" in limited.json()["detail"]


@pytest.fixture
def github_mode(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[httpx.Request]]:
    """GitHub sign-in on, with GitHub itself replaced by a fake."""
    monkeypatch.setattr(settings, "github_client_id", "client-id")
    monkeypatch.setattr(settings, "github_client_secret", SecretStr("client-secret"))
    seen: list[httpx.Request] = []

    def github(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path.endswith("/access_token"):
            return httpx.Response(200, json={"access_token": "token-123"})
        return httpx.Response(200, json={"id": 42, "login": "ada", "name": "Ada", "avatar_url": ""})

    monkeypatch.setattr(
        auth_api,
        "github_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(github)),
    )
    yield seen


async def test_signing_in_with_github(
    client: AsyncClient, github_mode: list[httpx.Request]
) -> None:
    anonymous = (await client.get("/api/auth/me")).json()
    assert anonymous == {"mode": "github", "user": None}
    assert (await client.post("/api/flows", json=ECHO_FLOW)).status_code == 401

    start = await client.get("/api/auth/github/login")
    assert start.status_code == 307
    assert start.headers["location"].startswith("https://github.com/login/oauth/authorize")
    state = start.cookies["ff_oauth_state"]
    assert f"state={state}" in start.headers["location"]

    forged = await client.get("/api/auth/github/callback", params={"code": "c", "state": "other"})
    assert forged.status_code == 400

    done = await client.get("/api/auth/github/callback", params={"code": "c", "state": state})
    assert done.status_code == 307 and done.headers["location"].endswith("/flows")
    assert github_mode[0].url.path.endswith("/access_token")
    assert github_mode[1].headers["authorization"] == "Bearer token-123"
    client.cookies.set(SESSION_COOKIE, done.cookies[SESSION_COOKIE])

    me = (await client.get("/api/auth/me")).json()
    assert me["user"]["login"] == "ada"
    mine = await create(client)

    # Someone else, or a forged cookie, cannot see it.
    client.cookies.set(SESSION_COOKIE, session_value("someone-else"))
    assert (await client.get(f"/api/flows/{mine['id']}")).status_code == 404
    assert (await client.get("/api/flows")).json() == []
    client.cookies.set(SESSION_COOKIE, done.cookies[SESSION_COOKIE][:-2] + "xx")
    assert (await client.get("/api/auth/me")).json()["user"] is None


def test_templates_default_to_a_model_the_provider_still_offers() -> None:
    from flowforge.providers.catalog import FALLBACK_MODELS

    for template in TEMPLATES:
        for node in template.document().nodes:
            provider = node.config.get("provider")
            if provider in FALLBACK_MODELS:
                assert node.config["model"] in FALLBACK_MODELS[provider], (template.id, node.id)
