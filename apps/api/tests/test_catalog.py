import httpx
import pytest
from httpx import AsyncClient

from flowforge.main import app
from flowforge.providers import catalog
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.catalog import chat_models, list_providers
from flowforge.providers.configured import get_providers
from flowforge.providers.openai_compat import OpenAICompatibleProvider


@pytest.fixture(autouse=True)
def empty_cache() -> None:
    catalog._cache.clear()


def provider(name: str, handler: httpx.MockTransport) -> OpenAICompatibleProvider:
    client = httpx.AsyncClient(transport=handler)
    return OpenAICompatibleProvider(name, "https://example.test/v1", "key", client=client)


def models_endpoint(ids: list[str], calls: list[str] | None = None) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(str(request.url))
        return httpx.Response(200, json={"data": [{"id": i} for i in ids]})

    return httpx.MockTransport(handler)


def test_chat_models_drops_speech_image_and_embedding_models() -> None:
    ids = [
        "models/gemini-2.5-pro",
        "gemini-2.5-flash",
        "gemini-2.5-flash-preview-tts",
        "gemini-3-pro-image",
        "gemini-embedding-001",
        "gemini-3.8-live",
        "gemma-4-31b-it",
        "lyria-3.5",
        "aqa",
    ]
    ids = [i.removeprefix("models/") for i in ids]
    assert chat_models("gemini", ids) == ["gemini-2.5-flash", "gemini-2.5-pro", "gemma-4-31b-it"]
    groq = ["whisper-large-v3", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-prompt-guard"]
    assert chat_models("groq", groq) == ["openai/gpt-oss-20b", "openai/gpt-oss-120b"]


async def test_set_up_providers_list_their_models_and_others_explain_the_setup() -> None:
    calls: list[str] = []
    groq = provider("groq", models_endpoint(["openai/gpt-oss-20b", "whisper-large-v3"], calls))
    found = {p.name: p for p in await list_providers(ProviderRegistry([groq]))}
    assert list(found) == ["groq", "gemini", "ollama", "openai_compatible", "anthropic"]
    assert found["groq"].configured and found["groq"].models == ["openai/gpt-oss-20b"]
    assert found["groq"].default_model == "openai/gpt-oss-20b"
    assert calls == ["https://example.test/v1/models"]
    gemini = found["gemini"]
    assert not gemini.configured and gemini.models == []
    assert gemini.setup_hint == "Add GEMINI_API_KEY to apps/api/.env"
    assert gemini.default_model == "gemini-2.5-flash"

    # The list is cached, so a second call does not ask the provider again.
    await list_providers(ProviderRegistry([groq]))
    assert len(calls) == 1


async def test_a_failed_listing_falls_back_to_known_models() -> None:
    down = httpx.MockTransport(lambda _: httpx.Response(503))
    found = await list_providers(ProviderRegistry([provider("gemini", down)]))
    gemini = next(p for p in found if p.name == "gemini")
    assert gemini.configured and gemini.models == catalog.FALLBACK_MODELS["gemini"]


async def test_ollama_is_set_up_only_while_it_answers() -> None:
    running = provider("ollama", models_endpoint(["nomic-embed-text:latest", "llama3.2:3b"]))
    found = await list_providers(ProviderRegistry([running]))
    ollama = next(p for p in found if p.name == "ollama")
    assert ollama.configured and ollama.models == ["llama3.2:3b"]

    catalog._cache.clear()

    def refused(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    stopped = provider("ollama", httpx.MockTransport(refused))
    found = await list_providers(ProviderRegistry([stopped]))
    ollama = next(p for p in found if p.name == "ollama")
    assert not ollama.configured and ollama.models == []
    assert ollama.setup_hint.startswith("Start Ollama")


async def test_the_endpoint_lists_providers(client: AsyncClient) -> None:
    groq = provider("groq", models_endpoint(["openai/gpt-oss-20b"]))
    app.dependency_overrides[get_providers] = lambda: ProviderRegistry([groq])
    body = (await client.get("/api/providers")).json()
    assert body[0] == {
        "name": "groq",
        "label": "Groq",
        "configured": True,
        "models": ["openai/gpt-oss-20b"],
        "defaultModel": "openai/gpt-oss-20b",
        "setupHint": "Add GROQ_API_KEY to apps/api/.env",
    }
