"""The LLM provider interface. Every provider streams chunks of text and reports token usage."""

from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

from flowforge.engine.errors import NodeError


@dataclass(frozen=True)
class Message:
    role: Literal["system", "user", "assistant"]
    content: str


@dataclass(frozen=True)
class Usage:
    input_tokens: int
    output_tokens: int


@dataclass(frozen=True)
class Chunk:
    text: str = ""
    usage: Usage | None = None
    """Set once, on the last chunk, by providers that report usage."""
    reasoning: str = ""
    """A reasoning model's thinking: not part of the reply, but paid for like it."""


@dataclass(frozen=True)
class GenerationParams:
    temperature: float = 0.7
    max_tokens: int | None = None
    json_mode: bool = False


class LLMProvider(Protocol):
    name: str

    def stream(
        self, messages: Sequence[Message], model: str, params: GenerationParams
    ) -> AsyncIterator[Chunk]: ...


SETUP_HINTS = {
    "ollama": "Start Ollama and pull a model, for example: ollama pull llama3.2:3b",
    "groq": "Add GROQ_API_KEY to apps/api/.env",
    "gemini": "Add GEMINI_API_KEY to apps/api/.env",
    "openai_compatible": (
        "Add OPENAI_COMPATIBLE_BASE_URL and OPENAI_COMPATIBLE_API_KEY to apps/api/.env"
    ),
    "anthropic": "Add ANTHROPIC_API_KEY to apps/api/.env",
}


class ProviderRegistry:
    def __init__(self, providers: Sequence[LLMProvider] = ()):
        self._providers = {p.name: p for p in providers}

    def find(self, name: str) -> LLMProvider | None:
        return self._providers.get(name)

    def get(self, name: str) -> LLMProvider:
        provider = self._providers.get(name)
        if provider is None:
            hint = SETUP_HINTS.get(name, "")
            raise NodeError(f"The {name} provider is not set up. {hint}".strip())
        return provider
