import json
from collections.abc import Callable

import httpx
import pytest

from flowforge.engine.errors import NodeError, TransientError
from flowforge.providers.base import Chunk, GenerationParams, Message
from flowforge.providers.configured import configured_providers
from flowforge.providers.openai_compat import OpenAICompatibleProvider
from flowforge.settings import Settings

Handler = Callable[[httpx.Request], httpx.Response]
MESSAGES = [Message("system", "Be brief"), Message("user", "Hi")]


def sse(*events: object) -> bytes:
    lines = [f"data: {json.dumps(e)}\n\n" for e in events] + ["data: [DONE]\n\n"]
    return "".join(lines).encode()


def provider(handler: Handler, name: str = "groq") -> OpenAICompatibleProvider:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(name, "https://example.test/v1/", "secret", client=client)


async def collect(p: OpenAICompatibleProvider, json_mode: bool = False) -> list[Chunk]:
    params = GenerationParams(temperature=0.2, json_mode=json_mode)
    return [c async for c in p.stream(MESSAGES, "some-model", params)]


async def test_streams_text_and_reports_usage_sent_at_the_end() -> None:
    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        body = sse(
            {"choices": [{"delta": {"role": "assistant", "content": ""}}]},
            {"choices": [{"delta": {"content": "Hello"}}]},
            {"choices": [{"delta": {"content": " there"}}]},
            {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 2}},
        )
        return httpx.Response(200, content=body)

    chunks = await collect(provider(handler))
    assert "".join(c.text for c in chunks) == "Hello there"
    assert chunks[-1].usage is not None
    assert (chunks[-1].usage.input_tokens, chunks[-1].usage.output_tokens) == (12, 2)

    request = sent[0]
    assert str(request.url) == "https://example.test/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer secret"
    body = json.loads(request.content)
    assert body["model"] == "some-model" and body["stream"] is True
    assert body["messages"] == [
        {"role": "system", "content": "Be brief"},
        {"role": "user", "content": "Hi"},
    ]
    assert "response_format" not in body


async def test_keeps_the_last_running_usage_total() -> None:
    # Gemini repeats a growing total on every chunk.
    def handler(request: httpx.Request) -> httpx.Response:
        body = sse(
            {
                "choices": [{"delta": {"content": "a"}}],
                "usage": {"prompt_tokens": 8, "completion_tokens": 1},
            },
            {
                "choices": [{"delta": {"content": "b"}}],
                "usage": {"prompt_tokens": 8, "completion_tokens": 2},
            },
        )
        return httpx.Response(200, content=body)

    chunks = await collect(provider(handler, "gemini"))
    usages = [c.usage for c in chunks if c.usage]
    assert len(usages) == 1 and usages[0].output_tokens == 2


async def test_json_mode_asks_for_a_json_object() -> None:
    bodies: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, content=sse({"choices": [{"delta": {"content": "{}"}}]}))

    await collect(provider(handler), json_mode=True)
    assert bodies[0]["response_format"] == {"type": "json_object"}


@pytest.mark.parametrize(
    ("status", "body", "error", "message"),
    [
        (429, {"error": {"message": "Slow down"}}, TransientError, "groq returned 429: Slow down"),
        (
            503,
            [{"error": {"message": "Overloaded"}}],
            TransientError,
            "groq returned 503: Overloaded",
        ),
        (
            400,
            {"error": {"message": "Bad temperature"}},
            NodeError,
            "groq returned 400: Bad temperature",
        ),
        (401, {"error": {"message": "Invalid key"}}, NodeError, "groq rejected the API key (401)"),
        (
            404,
            {"error": {"message": "nope"}},
            NodeError,
            "groq has no model called 'some-model'. Try",
        ),
    ],
)
async def test_maps_http_errors_to_retryable_or_final(
    status: int, body: object, error: type[Exception], message: str
) -> None:
    p = provider(lambda _: httpx.Response(status, json=body))
    with pytest.raises(error) as caught:
        await collect(p)
    assert str(caught.value).startswith(message)


async def test_network_failures_are_retryable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    with pytest.raises(TransientError, match="Could not reach groq"):
        await collect(provider(handler))


async def test_an_error_inside_the_stream_is_retryable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=sse({"error": {"message": "Stream broke"}}))

    with pytest.raises(TransientError, match="Stream broke"):
        await collect(provider(handler))


def test_only_providers_with_keys_are_registered() -> None:
    config = Settings.model_validate({"GROQ_API_KEY": "gsk_test", "GEMINI_API_KEY": ""})
    registry = configured_providers(config)
    assert registry.get("groq").name == "groq"
    with pytest.raises(NodeError, match="Add GEMINI_API_KEY"):
        registry.get("gemini")


@pytest.mark.parametrize(
    ("setting", "url"),
    [
        ("http://localhost:11434", "http://localhost:11434/v1/chat/completions"),
        ("http://localhost:11434/v1/", "http://localhost:11434/v1/chat/completions"),
    ],
)
def test_ollama_is_reached_through_its_openai_style_api(setting: str, url: str) -> None:
    config = Settings.model_validate({"OLLAMA_BASE_URL": setting})
    ollama = configured_providers(config).get("ollama")
    assert isinstance(ollama, OpenAICompatibleProvider)
    assert ollama._url == url


def test_ollama_is_off_without_a_url() -> None:
    config = Settings.model_validate({"OLLAMA_BASE_URL": ""})
    with pytest.raises(NodeError, match="Start Ollama"):
        configured_providers(config).get("ollama")


async def test_reasoning_is_kept_apart_from_the_reply_and_replies_can_be_capped() -> None:
    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        body = sse(
            {"choices": [{"delta": {"reasoning": "The user wants a greeting."}}]},
            {"choices": [{"delta": {"reasoning_content": " Keep it short."}}]},
            {"choices": [{"delta": {"content": "Hi!"}}]},
        )
        return httpx.Response(200, content=body)

    params = GenerationParams(max_tokens=50)
    chunks = [c async for c in provider(handler).stream(MESSAGES, "some-model", params)]
    assert "".join(c.text for c in chunks) == "Hi!"
    assert "".join(c.reasoning for c in chunks) == "The user wants a greeting. Keep it short."
    assert json.loads(sent[0].content)["max_tokens"] == 50


async def test_a_reply_cut_off_partway_is_retried_not_passed_on() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        # No finish reason and no [DONE]: the server closed the connection mid-reply.
        cut = f"data: {json.dumps({'choices': [{'delta': {'content': 'Rivers are'}}]})}\n\n"
        return httpx.Response(200, content=cut.encode())

    with pytest.raises(TransientError, match="stopped sending the reply partway"):
        await collect(provider(handler, name="gemini"))


async def test_a_finish_reason_without_done_is_a_complete_reply() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        event = {"choices": [{"delta": {"content": "Hi"}, "finish_reason": "stop"}]}
        return httpx.Response(200, content=f"data: {json.dumps(event)}\n\n".encode())

    chunks = await collect(provider(handler))
    assert "".join(c.text for c in chunks) == "Hi"


def test_retry_after_is_read_from_the_header_or_the_message() -> None:
    import httpx

    from flowforge.providers.openai_compat import retry_after

    def response(**headers: str) -> httpx.Response:
        return httpx.Response(429, headers=headers)

    assert retry_after(response(**{"retry-after": "3"}), "") == 3.0
    assert retry_after(response(), "Please try again in 1.53s. Need more tokens?") == 1.53
    assert retry_after(response(), "Please try again in 2m3.5s.") == 123.5
    assert retry_after(response(), "Please try again in 450ms.") == 0.45
    assert retry_after(response(), "slow down") is None
