"""What the editor offers in the Provider and Model fields: every provider, whether it is set up,
and the chat models it has. Model lists come from the providers themselves and are cached."""

import asyncio
import logging
import re
import time

from flowforge.providers.base import SETUP_HINTS, ProviderRegistry
from flowforge.providers.openai_compat import SUGGESTED_MODELS, OpenAICompatibleProvider
from flowforge.schemas import ProviderInfo

logger = logging.getLogger(__name__)

LABELS = {
    "groq": "Groq",
    "gemini": "Gemini",
    "ollama": "Ollama (on this computer)",
    "openai_compatible": "OpenAI-compatible server",
    "anthropic": "Anthropic",
}
DEFAULT_MODELS = {**SUGGESTED_MODELS, "ollama": "llama3.2:3b"}

# Shown when a provider is set up but its model list cannot be fetched.
FALLBACK_MODELS = {
    "groq": ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
    "gemini": ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"],
}

# Model lists mix in speech, image, embedding and realtime models that an LLM node cannot use.
NOT_CHAT = re.compile(
    r"tts|image|banana|embed|whisper|orpheus|guard|transcri|audio|live|lyria|robotics|"
    r"computer-use|deep-research|antigravity|genie|aqa|decision|customtools"
)
CHAT_PREFIXES = {"gemini": ("gemini-", "gemma-")}

# Providers on this computer. Their URL is set by default, so they count as set up only while
# they answer; otherwise the editor would offer Ollama whenever it is not running.
LOCAL = {"ollama"}

CACHE_SECONDS = 600.0
RETRY_SECONDS = 60.0
LOCAL_CACHE_SECONDS = 15.0
_cache: dict[str, tuple[float, list[str] | None]] = {}


def chat_models(provider: str, ids: list[str]) -> list[str]:
    """Drops models that are not for chat, and puts the default model first."""
    prefixes = CHAT_PREFIXES.get(provider)
    keep = sorted(
        {
            m
            for m in ids
            if not NOT_CHAT.search(m.lower()) and (prefixes is None or m.startswith(prefixes))
        }
    )
    default = DEFAULT_MODELS.get(provider)
    if default in keep:
        keep.remove(default)
        keep.insert(0, default)
    return keep


async def _models(provider: OpenAICompatibleProvider, now: float) -> list[str] | None:
    """The provider's chat models; None when a local provider does not answer."""
    cached = _cache.get(provider.name)
    if cached and cached[0] > now:
        return cached[1]
    local = provider.name in LOCAL
    models: list[str] | None
    try:
        models = chat_models(provider.name, await provider.list_models())
        expires = now + (LOCAL_CACHE_SECONDS if local else CACHE_SECONDS)
    except Exception as e:  # noqa: BLE001 - any failure falls back to the built-in list
        logger.warning("Could not list %s models: %s", provider.name, e)
        models = None if local else FALLBACK_MODELS.get(provider.name, [])
        expires = now + (LOCAL_CACHE_SECONDS if local else RETRY_SECONDS)
    _cache[provider.name] = (expires, models)
    return models


async def _no_models() -> list[str] | None:
    return []


async def list_providers(registry: ProviderRegistry) -> list[ProviderInfo]:
    now = time.monotonic()
    providers = {name: registry.find(name) for name in LABELS}
    lists = await asyncio.gather(
        *(
            _models(p, now) if isinstance(p, OpenAICompatibleProvider) else _no_models()
            for p in providers.values()
        )
    )
    found: list[ProviderInfo] = []
    for (name, provider), models in zip(providers.items(), lists, strict=True):
        found.append(
            ProviderInfo(
                name=name,
                label=LABELS[name],
                configured=provider is not None and models is not None,
                models=models or [],
                default_model=DEFAULT_MODELS.get(name, models[0] if models else ""),
                setup_hint=SETUP_HINTS.get(name, ""),
            )
        )
    return found
