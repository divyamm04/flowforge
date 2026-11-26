from flowforge.providers.fake import FakeProvider
from tests.engine.helpers import Harness, flow, node

LLM = {"provider": "fake", "model": "test"}
RETRY = {"maxAttempts": 3, "backoffSeconds": 1, "timeoutSeconds": 5}


async def test_llm_streams_batched_tokens_and_counts_usage() -> None:
    reply = " ".join(f"word{i}" for i in range(150))
    provider = FakeProvider([reply], token_delay=0.002)
    h = Harness(providers=[provider])
    doc = flow(
        [
            node("q", "text_input", text="Ada"),
            node("llm", "llm", prompt="Say hi to {{name}}", systemPrompt="Be brief", **LLM),
        ],
        ["q.text > llm.name"],
    )
    result = await h.run(doc)
    assert result.outcomes["llm"].outputs["text"] == reply
    tokens = h.recorder.of("node_token", "llm")
    assert "".join(str(e.payload["text"]) for e in tokens) == reply
    assert 1 < len(tokens) < 150  # batched, not one event per token
    assert [m.content for m in provider.calls[0]] == ["Be brief", "Say hi to Ada"]
    succeeded = h.recorder.of("node_succeeded", "llm")[0].payload
    assert succeeded["tokensOut"] == 150 and result.usage.tokens_out == 150


async def test_rate_limits_are_retried() -> None:
    h = Harness(providers=[FakeProvider(["ok"], transient_failures=1)])
    result = await h.run(flow([node("llm", "llm", prompt="hi", settings=RETRY, **LLM)], []))
    assert result.status == "succeeded"
    assert h.recorder.of("node_retrying")[0].payload["error"] == "429 Too Many Requests"


async def test_a_missing_provider_explains_the_setup() -> None:
    h = Harness()
    await h.run(flow([node("llm", "llm", prompt="hi", provider="groq")], []))
    error = h.recorder.of("node_failed")[0].payload["error"]
    assert error == "The groq provider is not set up. Add GROQ_API_KEY to apps/api/.env"


async def test_classifier_maps_the_reply_to_a_label() -> None:
    h = Harness(providers=[FakeProvider(["Urgent."])])
    doc = flow(
        [
            node("mail", "text_input", text="Server is down"),
            node("cls", "classifier", labels=["urgent", "normal", "spam"], **LLM),
        ],
        ["mail.text > cls.text"],
    )
    result = await h.run(doc)
    assert result.outcomes["cls"].outputs == {"label": "urgent"}


async def test_classifier_rejects_an_answer_outside_the_labels() -> None:
    h = Harness(providers=[FakeProvider(["Maybe"])])
    doc = flow(
        [node("t", "text_input", text="x"), node("cls", "classifier", labels=["a", "b"], **LLM)],
        ["t.text > cls.text"],
    )
    await h.run(doc)
    assert "not one of" in str(h.recorder.of("node_failed")[0].payload["error"])


SCHEMA = {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}


async def test_extractor_retries_once_with_the_error() -> None:
    provider = FakeProvider(['Sure! {"nom": 1}', '```json\n{"name": "Ada"}\n```'])
    h = Harness(providers=[provider])
    doc = flow(
        [
            node("t", "text_input", text="Ada Lovelace"),
            node("ex", "extractor", outputSchema=SCHEMA, **LLM),
        ],
        ["t.text > ex.text"],
    )
    result = await h.run(doc)
    assert result.outcomes["ex"].outputs == {"data": {"name": "Ada"}}
    assert "'name' is a required property" in provider.calls[1][-1].content


async def test_extractor_gives_up_after_the_retry() -> None:
    h = Harness(providers=[FakeProvider(["no json here", "still none"])])
    doc = flow(
        [node("t", "text_input", text="x"), node("ex", "extractor", outputSchema=SCHEMA, **LLM)],
        ["t.text > ex.text"],
    )
    result = await h.run(doc)
    assert result.status == "failed"
    assert "did not match the schema" in str(h.recorder.of("node_failed")[0].payload["error"])
