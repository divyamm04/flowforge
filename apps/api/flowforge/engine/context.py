import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from flowforge.providers.base import ProviderRegistry

if TYPE_CHECKING:
    from flowforge.engine.scheduler import _Engine

TOKEN_FLUSH_SECONDS = 0.04


@dataclass
class Usage:
    tokens_in: int = 0
    tokens_out: int = 0
    cost: float = 0.0


class NodeContext:
    """What a node implementation can do besides compute: log, stream tokens, report usage."""

    def __init__(self, engine: "_Engine", node_id: str, attempt: int, iteration: int | None):
        self._engine = engine
        self.node_id = node_id
        self.attempt = attempt
        self.iteration = iteration
        self.usage = Usage()
        # Estimated spend not yet in `usage`, counted against the run's limits while it streams.
        self.reserved = Usage()
        self._buffer: list[str] = []
        self._streamed = 0
        self._last_flush = time.monotonic()

    @property
    def providers(self) -> ProviderRegistry:
        return self._engine.options.providers

    async def log(self, message: str, level: str = "info") -> None:
        await self._emit("node_log", message=message, level=level)

    async def token(self, text: str) -> None:
        """Streams model output. Tokens are batched about every 40 ms: smooth to watch, and far
        fewer events to send and store than one per token."""
        self._buffer.append(text)
        self._streamed += 1
        if time.monotonic() - self._last_flush >= TOKEN_FLUSH_SECONDS:
            await self.flush()

    async def flush(self) -> None:
        if self._buffer:
            text = "".join(self._buffer)
            self._buffer.clear()
            await self._emit("node_token", text=text, count=self._streamed)
        self._last_flush = time.monotonic()

    def add_usage(self, tokens_in: int, tokens_out: int, cost: float) -> None:
        self.usage.tokens_in += tokens_in
        self.usage.tokens_out += tokens_out
        self.usage.cost += cost

    def reserve(self, tokens_in: int = 0, tokens_out: int = 0, cost: float = 0.0) -> None:
        """Counts spend as it happens, before the provider reports the real totals, and raises
        LimitReached once the run would pass its limit. Call it before a model call with the
        prompt's estimate, and for each streamed piece of the reply."""
        self.reserved.tokens_in += tokens_in
        self.reserved.tokens_out += tokens_out
        self.reserved.cost += cost
        self._engine.check_limits()

    def tokens_left(self) -> int | None:
        """What the run's token limit still allows, or None when it has none. Pass it to the
        provider as the reply's maximum, so the provider stops where the limit is."""
        return self._engine.tokens_left()

    def token_limit_reached(self) -> Exception:
        return self._engine.reach_token_limit()

    async def _emit(self, type_: Any, **payload: Any) -> None:
        if self.iteration is not None:
            payload["iteration"] = self.iteration
        await self._engine.emit(type_, node_id=self.node_id, **payload)
