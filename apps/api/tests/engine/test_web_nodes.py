import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from flowforge.nodes.impl import web
from flowforge.settings import settings
from tests.engine.helpers import Harness, flow, node

Handler = Callable[[httpx.Request], httpx.Response]
Server = Callable[..., None]
PUBLIC_IP = "93.184.216.34"
ONE_TRY = {"maxAttempts": 1, "backoffSeconds": 1, "timeoutSeconds": 5}
TWO_TRIES = {"maxAttempts": 2, "backoffSeconds": 1, "timeoutSeconds": 5}

PAGE = """<!doctype html><html><head><title>Otters</title><style>p{color:red}</style>
<script>alert("hi")</script></head><body><nav>Home | About</nav>
<main><h1>All about otters</h1><p>Otters  are
semiaquatic.</p><ul><li>Sea otter</li><li>River otter</li></ul></main>
<footer>(c) 2026</footer></body></html>"""


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Server:
    """Routes the web nodes' requests to a handler, and their DNS lookups to a fixed table."""

    def install(handler: Handler, hosts: dict[str, str] | None = None) -> None:
        table = hosts or {}

        async def resolve(host: str) -> list[str]:
            return [table.get(host, PUBLIC_IP)]

        monkeypatch.setattr(web, "transport", httpx.MockTransport(handler))
        monkeypatch.setattr(web, "resolve", resolve)

    return install


async def run_one(type_: str, inputs: dict[str, object] | None = None, **config: Any) -> Harness:
    nodes = [node("n", type_, settings=config.pop("settings", ONE_TRY), **config)]
    edges = []
    for i, (port, value) in enumerate((inputs or {}).items()):
        # Text comes from a Text Input; anything else from a trigger's JSON payload.
        if isinstance(value, str):
            nodes.append(node(f"in{i}", "text_input", text=value))
            edges.append(f"in{i}.text > n.{port}")
        else:
            nodes.append(node(f"in{i}", "manual_trigger", payload=value))
            edges.append(f"in{i}.payload > n.{port}")
    h = Harness()
    await h.run(flow(nodes, edges))
    return h


def output(h: Harness, name: str) -> object:
    outputs = h.recorder.of("node_succeeded", "n")[0].payload["outputs"]
    assert isinstance(outputs, dict)
    return outputs[name]


def error(h: Harness) -> str:
    return str(h.recorder.of("node_failed", "n")[0].payload["error"])


def test_html_to_text_keeps_the_readable_part() -> None:
    text = web.html_to_text(PAGE)
    assert text == (
        "# Otters\n\nAll about otters\nOtters are semiaquatic.\n- Sea otter\n- River otter"
    )


def test_a_page_that_never_closes_head_still_has_text() -> None:
    assert web.html_to_text("<html><head><title>T</title><body><p>Hello</p>") == "# T\n\nHello"


async def test_url_fetch_returns_the_page_text(server: Server) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, text=PAGE, headers={"content-type": "text/html; charset=utf-8"})

    server(handler)
    h = await run_one("url_fetch", url="https://otters.example/")
    assert str(output(h, "text")).startswith("# Otters\n\nAll about otters")
    assert seen[0].headers["user-agent"].startswith("FlowForge/0.1 (visual workflow builder; +http")


async def test_url_fetch_prefers_a_connected_url(server: Server) -> None:
    server(lambda r: httpx.Response(200, text=f"from {r.url.host}"))
    h = await run_one("url_fetch", {"url": "https://wired.example/x"}, url="https://typed.example")
    assert output(h, "text") == "from wired.example"


async def test_private_addresses_are_refused(server: Server) -> None:
    server(lambda r: httpx.Response(200, text="secret"), {"router.example": "192.168.1.1"})
    h = await run_one("url_fetch", url="http://router.example/admin")
    assert "router.example is on this computer or a private network" in error(h)


async def test_loopback_names_are_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    async def resolve(host: str) -> list[str]:
        return ["127.0.0.1", "::1"]

    monkeypatch.setattr(web, "resolve", resolve)
    h = await run_one("url_fetch", url="http://localhost:8000/api/flows")
    assert "localhost is on this computer or a private network" in error(h)


async def test_a_redirect_to_a_private_address_is_refused(server: Server) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "public.example":
            return httpx.Response(302, headers={"location": "http://metadata.example/latest"})
        return httpx.Response(200, text="cloud credentials")

    server(handler, {"metadata.example": "169.254.169.254"})
    h = await run_one("url_fetch", url="https://public.example/")
    assert "metadata.example" in error(h)


async def test_private_addresses_can_be_allowed(
    server: Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    server(lambda r: httpx.Response(200, text="local api"), {"dev.example": "127.0.0.1"})
    monkeypatch.setattr(settings, "allow_private_urls", True)
    h = await run_one("url_fetch", url="http://dev.example/")
    assert output(h, "text") == "local api"


async def test_only_web_urls_are_fetched(server: Server) -> None:
    server(lambda r: httpx.Response(200))
    h = await run_one("url_fetch", url="file:///etc/passwd")
    assert error(h) == "Only http and https URLs work, not 'file:///etc/passwd'"


async def test_large_responses_are_cut_off(server: Server) -> None:
    server(lambda r: httpx.Response(200, content=b"x" * (web.MAX_BYTES + 1)))
    h = await run_one("url_fetch", url="https://big.example/")
    assert error(h) == "The response is larger than 5 MB"


async def test_http_request_sends_json_and_parses_the_reply(server: Server) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(201, json={"id": 7, "echo": json.loads(request.content)})

    server(handler)
    h = await run_one(
        "http_request",
        {"body": {"name": "Ada"}},
        method="POST",
        url="https://api.example/users",
        headers={"Authorization": "Bearer t"},
    )
    assert output(h, "status") == "201"
    assert json.loads(str(output(h, "body"))) == {"id": 7, "echo": {"name": "Ada"}}
    assert seen[0].method == "POST" and seen[0].headers["authorization"] == "Bearer t"


async def test_http_request_passes_client_errors_on(server: Server) -> None:
    server(lambda r: httpx.Response(404, json={"error": "no such user"}))
    h = await run_one("http_request", url="https://api.example/users/9")
    assert output(h, "status") == "404"
    assert h.recorder.of("node_log", "n")[0].payload["message"] == "The server answered 404"


async def test_http_request_retries_server_errors(server: Server) -> None:
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return (
            httpx.Response(503, text="busy") if len(calls) == 1 else httpx.Response(200, text="ok")
        )

    server(handler)
    h = await run_one("http_request", url="https://api.example/", settings=TWO_TRIES)
    assert output(h, "body") == "ok" and len(calls) == 2
    retry = h.recorder.of("node_retrying", "n")[0].payload["error"]
    assert retry == "https://api.example/ returned 503: busy"


async def test_webhook_posts_the_payload(server: Server) -> None:
    bodies: list[object] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(204)

    server(handler)
    h = await run_one("webhook", {"payload": {"done": True}}, url="https://hooks.example/x")
    assert bodies == [{"done": True}]
    assert h.recorder.status("n") == "succeeded"


async def test_a_refused_webhook_fails(server: Server) -> None:
    server(lambda r: httpx.Response(400, text="bad signature"))
    h = await run_one("webhook", {"payload": "x"}, url="https://hooks.example/x")
    assert error(h) == "The webhook returned 400: bad signature"
