from collections.abc import AsyncIterator, Sequence

import pytest

from flowforge.engine.scheduler import Budget
from flowforge.providers import pricing
from flowforge.providers.base import Chunk, GenerationParams, Message
from flowforge.providers.base import Usage as ProviderUsage
from flowforge.providers.fake import FakeProvider
from tests.engine.helpers import Harness, flow, node

LLM = {"provider": "fake", "model": "test"}
LONG = " ".join(f"word{i}" for i in range(500))


async def test_a_long_reply_stops_at_the_token_limit() -> None:
    h = Harness(providers=[FakeProvider([LONG])], budget=Budget(max_tokens=100))
    result = await h.run(
        flow(
            [node("llm", "llm", prompt="Write a lot", **LLM), node("out", "text_output")],
            ["llm.text > out.text"],
        )
    )
    error = "Stopped at this run's limit of 100 tokens"
    assert h.recorder.of("node_failed", "llm")[0].payload["error"] == error
    assert h.recorder.status("out") == "skipped"
    streamed = "".join(str(e.payload["text"]) for e in h.recorder.of("node_token", "llm"))
    assert 0 < len(streamed.split()) < 120
    finished = h.recorder.of("run_finished")[0].payload
    assert finished["status"] == "failed" and finished["error"] == error
    # The cut-short reply's estimate is counted, so the run's totals show what was spent.
    assert 90 < result.usage.tokens_in + result.usage.tokens_out <= 102


async def test_nothing_new_starts_after_the_limit() -> None:
    h = Harness(providers=[FakeProvider([LONG])], budget=Budget(max_tokens=50))
    await h.run(
        flow(
            [
                node("llm", "llm", prompt="Write a lot", **LLM),
                node("slow", "probe", delay=0.3),
                node("after", "probe"),
            ],
            ["slow.out > after.in"],
        )
    )
    assert h.recorder.status("llm") == "failed"
    assert h.recorder.status("slow") == "succeeded"  # already running, so it finishes
    assert h.recorder.of("node_skipped", "after")[0].payload["reason"] == "limit_reached"


async def test_a_model_call_that_would_pass_the_limit_is_not_made() -> None:
    reply = " ".join(["word"] * 30)
    provider = FakeProvider([reply, "never"])
    h = Harness(providers=[provider], budget=Budget(max_tokens=45))
    await h.run(
        flow(
            [
                node("first", "llm", prompt="hi", **LLM),
                node("second", "llm", prompt="Summarize: {{input}}", **LLM),
            ],
            ["first.text > second.input"],
        )
    )
    assert h.recorder.status("first") == "succeeded"
    assert h.recorder.status("second") == "failed"
    assert len(provider.calls) == 1
    assert not h.recorder.of("node_token", "second")


async def test_the_cost_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    # $1,000 per million tokens: 8.5 paise a token at 85 rupees to the dollar.
    monkeypatch.setitem(pricing._USD_PER_MILLION, ("fake", "test"), (1000.0, 1000.0))
    h = Harness(providers=[FakeProvider([LONG])], budget=Budget(max_cost=2.0))
    result = await h.run(flow([node("llm", "llm", prompt="Write a lot", **LLM)], []))
    error = "Stopped at this run's limit of ₹2"
    assert h.recorder.of("node_failed", "llm")[0].payload["error"] == error
    assert 1.9 < result.usage.cost <= 2.1


async def test_limits_can_say_whose_they_are() -> None:
    budget = Budget(max_tokens=20, tokens_message="Stopped at today's limit of 5,000 tokens")
    h = Harness(providers=[FakeProvider([LONG])], budget=budget)
    await h.run(flow([node("llm", "llm", prompt="Write a lot", **LLM)], []))
    error = h.recorder.of("node_failed", "llm")[0].payload["error"]
    assert error == "Stopped at today's limit of 5,000 tokens"


async def test_the_provider_is_asked_to_stop_where_the_limit_is() -> None:
    provider = FakeProvider([LONG])
    h = Harness(providers=[provider], budget=Budget(max_tokens=100))
    result = await h.run(flow([node("llm", "llm", prompt="Write a lot", **LLM)], []))
    # The reply was cut off at the limit, so it is unfinished: the node fails, nothing passes on.
    assert h.recorder.status("llm") == "failed"
    assert result.status == "failed"
    # Spend is checked as each piece arrives, so it can pass the limit by that one piece.
    assert result.usage.tokens_in + result.usage.tokens_out <= 102


async def test_without_limits_the_provider_is_not_capped() -> None:
    h = Harness(providers=[FakeProvider([LONG])])
    result = await h.run(flow([node("llm", "llm", prompt="Write a lot", **LLM)], []))
    assert result.status == "succeeded" and result.usage.tokens_out == 500


class CountsAPromptLater(FakeProvider):
    """Reports far more prompt tokens than the editor could estimate, as a long system prompt
    added by a provider would."""

    async def stream(
        self, messages: Sequence[Message], model: str, params: GenerationParams
    ) -> AsyncIterator[Chunk]:
        yield Chunk(text="ok")
        yield Chunk(usage=ProviderUsage(input_tokens=500, output_tokens=1))


async def test_a_run_stopped_by_its_limit_fails_even_when_no_node_did() -> None:
    h = Harness(providers=[CountsAPromptLater()], budget=Budget(max_tokens=100))
    result = await h.run(
        flow(
            [node("llm", "llm", prompt="hi", **LLM), node("out", "text_output")],
            ["llm.text > out.text"],
        )
    )
    assert h.recorder.status("llm") == "succeeded"
    assert h.recorder.of("node_skipped", "out")[0].payload["reason"] == "limit_reached"
    assert result.status == "failed"
    error = h.recorder.of("run_finished")[0].payload["error"]
    assert error == "Stopped at this run's limit of 100 tokens"


async def test_the_reply_cap_is_sent_only_near_the_limit() -> None:
    """A cap above a model's maximum makes providers refuse the call, so a large budget is
    enforced while streaming instead."""
    seen: list[int | None] = []

    class Records(FakeProvider):
        async def stream(
            self, messages: Sequence[Message], model: str, params: GenerationParams
        ) -> AsyncIterator[Chunk]:
            seen.append(params.max_tokens)
            async for chunk in super().stream(messages, model, params):
                yield chunk

    doc = flow([node("llm", "llm", prompt="hi", **LLM)], [])
    await Harness(providers=[Records(["ok"])], budget=Budget(max_tokens=100_000)).run(doc)
    await Harness(providers=[Records(["ok"])], budget=Budget(max_tokens=100)).run(doc)
    assert seen[0] is None
    assert seen[1] is not None and seen[1] < 100


async def test_a_rate_limit_waits_as_long_as_the_provider_asks() -> None:
    from flowforge.engine.errors import TransientError

    class RateLimited(FakeProvider):
        async def stream(
            self, messages: Sequence[Message], model: str, params: GenerationParams
        ) -> AsyncIterator[Chunk]:
            if not self.calls:
                self.calls.append(list(messages))
                raise TransientError("fake returned 429", retry_after=7.5)
            async for chunk in super().stream(messages, model, params):
                yield chunk

    h = Harness(providers=[RateLimited(["ok"])])
    await h.run(flow([node("llm", "llm", prompt="hi", **LLM)], []))
    assert h.recorder.status("llm") == "succeeded"
    assert h.sleeps == [7.5]
