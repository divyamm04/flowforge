"""Builds the provider registry from settings. A provider is available when its key is set, and the
rest fail with the setup hint from SETUP_HINTS when a node asks for them."""

from flowforge.providers.base import LLMProvider, ProviderRegistry
from flowforge.providers.openai_compat import (
    GEMINI_BASE_URL,
    GROQ_BASE_URL,
    OpenAICompatibleProvider,
)
from flowforge.settings import Settings, settings


def ollama_api_url(base_url: str) -> str:
    """Ollama serves the OpenAI-style API under /v1; the setting is the plain server address."""
    base = base_url.rstrip("/")
    return base if base.endswith("/v1") else base + "/v1"


def configured_providers(config: Settings = settings) -> ProviderRegistry:
    providers: list[LLMProvider] = []
    if key := config.groq_api_key.get_secret_value():
        providers.append(OpenAICompatibleProvider("groq", GROQ_BASE_URL, key))
    if key := config.gemini_api_key.get_secret_value():
        providers.append(OpenAICompatibleProvider("gemini", GEMINI_BASE_URL, key))
    if config.ollama_base_url:
        providers.append(OpenAICompatibleProvider("ollama", ollama_api_url(config.ollama_base_url)))
    if config.openai_compatible_base_url:
        providers.append(
            OpenAICompatibleProvider(
                "openai_compatible",
                config.openai_compatible_base_url,
                config.openai_compatible_api_key.get_secret_value(),
            )
        )
    return ProviderRegistry(providers)


def get_providers() -> ProviderRegistry:
    """The FastAPI dependency, without arguments, so tests can swap in fake providers."""
    return configured_providers()
