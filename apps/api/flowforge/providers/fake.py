"""A provider for tests and offline demos. It streams canned replies word by word."""

import asyncio
from collections.abc import AsyncIterator, Callable, Sequence

from flowforge.engine.errors import TransientError
from flowforge.providers.base import Chunk, GenerationParams, Message, Usage

Reply = str | Callable[[Sequence[Message]], str]


class FakeProvider:
    def __init__(
        self,
        replies: Sequence[Reply] = ("This is a reply from the fake model.",),
        *,
        name: str = "fake",
        token_delay: float = 0.0,
        transient_failures: int = 0,
    ):
        self.name = name
        self._replies = list(replies)
        self._token_delay = token_delay
        self._failures_left = transient_failures
        self.calls: list[list[Message]] = []

    async def stream(
        self, messages: Sequence[Message], model: str, params: GenerationParams
    ) -> AsyncIterator[Chunk]:
        self.calls.append(list(messages))
        if self._failures_left > 0:
            self._failures_left -= 1
            raise TransientError("429 Too Many Requests")
        reply = self._replies[min(len(self.calls), len(self._replies)) - 1]
        text = reply(messages) if callable(reply) else reply
        words = text.split(" ")
        if params.max_tokens is not None:
            words = words[: params.max_tokens]  # one word is one token here
        for i, word in enumerate(words):
            if self._token_delay:
                await asyncio.sleep(self._token_delay)
            yield Chunk(text=word if i == 0 else " " + word)
        prompt = sum(len(m.content) for m in messages)
        yield Chunk(usage=Usage(input_tokens=prompt // 4 + 1, output_tokens=len(words)))
