"""Nodes that call a language model through a provider."""

import json
from collections.abc import Mapping, Sequence
from typing import Any

from jsonschema import Draft202012Validator

from flowforge.engine.context import NodeContext
from flowforge.engine.errors import LimitReached, NodeError, TransientError
from flowforge.engine.registry import Outputs
from flowforge.nodes.base import LLMConfig
from flowforge.nodes.definitions import ClassifierConfig, ExtractorConfig, LLMPromptConfig
from flowforge.nodes.impl.common import implements, parse_json_reply, render
from flowforge.providers.base import GenerationParams, Message, Usage
from flowforge.providers.pricing import cost_inr, estimate_tokens

# The largest reply cap every supported model accepts (some Groq models stop at 4,096).
PROVIDER_SAFE_MAX_TOKENS = 4096


async def complete(
    ctx: NodeContext, cfg: LLMConfig, messages: Sequence[Message], *, json_mode: bool = False
) -> str:
    """Streams a reply, sending tokens to the canvas as they arrive, and records usage. Spend is
    counted against the run's limits as it streams, so a long reply stops at the limit."""
    provider = ctx.providers.get(cfg.provider)

    def cost(tokens_in: int, tokens_out: int) -> float:
        return cost_inr(cfg.provider, cfg.model, Usage(tokens_in, tokens_out))

    sent = estimate_tokens(" ".join(m.content for m in messages))
    received = 0
    # Checked before calling, so a run already at its limit spends nothing more.
    ctx.reserve(sent, 0, cost(sent, 0))
    # Near the limit, the provider stops the reply where the limit is. That also covers a
    # reasoning model's thinking, which some providers do not stream. Further from it the cap is
    # left out, because providers refuse one above the model's own maximum (65,536 on Groq's
    # gpt-oss), and the streamed count below still stops the reply at the limit.
    cap = ctx.tokens_left()
    params = GenerationParams(
        temperature=cfg.temperature,
        json_mode=json_mode,
        max_tokens=max(1, cap) if cap is not None and cap <= PROVIDER_SAFE_MAX_TOKENS else None,
    )
    parts: list[str] = []
    usage = None
    try:
        async for chunk in provider.stream(messages, cfg.model, params):
            if chunk.text:
                parts.append(chunk.text)
                await ctx.token(chunk.text)
            if chunk.text or chunk.reasoning:
                more = estimate_tokens(chunk.text or chunk.reasoning)
                received += more
                ctx.reserve(0, more, cost(sent, received) - cost(sent, received - more))
            if chunk.usage:
                usage = chunk.usage
    except (LimitReached, TransientError) as e:
        # A reply cut short has no totals from the provider, so the estimate stands. A call
        # refused before any reply (a rate limit, say) spent nothing.
        if received or isinstance(e, LimitReached):
            ctx.add_usage(sent, received, cost(sent, received))
        raise
    text = "".join(parts)
    if usage is None:
        usage = Usage(sent, estimate_tokens(text))
    ctx.add_usage(usage.input_tokens, usage.output_tokens, cost_inr(cfg.provider, cfg.model, usage))
    if cap is not None and usage.output_tokens >= cap:
        # Cut off by the limit, so the reply is unfinished: stop rather than pass it on.
        raise ctx.token_limit_reached()
    return text


@implements("llm", LLMPromptConfig)
async def llm(ctx: NodeContext, inputs: Mapping[str, Any], cfg: LLMPromptConfig) -> Outputs:
    messages = [Message("system", cfg.system_prompt)] if cfg.system_prompt.strip() else []
    messages.append(Message("user", render(cfg.prompt, inputs)))
    return {"text": await complete(ctx, cfg, messages)}


def match_label(answer: str, labels: Sequence[str]) -> str | None:
    cleaned = answer.strip().strip("\"'`.*").strip().lower()
    for label in labels:
        if cleaned == label.lower():
            return label
    found = [label for label in labels if label.lower() in answer.lower()]
    return found[0] if len(found) == 1 else None


@implements("classifier", ClassifierConfig)
async def classifier(ctx: NodeContext, inputs: Mapping[str, Any], cfg: ClassifierConfig) -> Outputs:
    rules = f"\n{cfg.instructions.strip()}" if cfg.instructions.strip() else ""
    system = (
        "Classify the user's text with exactly one of these labels: "
        f"{', '.join(cfg.labels)}. Reply with the label only.{rules}"
    )
    answer = await complete(ctx, cfg, [Message("system", system), Message("user", inputs["text"])])
    label = match_label(answer, cfg.labels)
    if label is None:
        raise NodeError(f"The model answered {answer.strip()[:80]!r}, not one of {cfg.labels}")
    return {"label": label}


@implements("extractor", ExtractorConfig)
async def extractor(ctx: NodeContext, inputs: Mapping[str, Any], cfg: ExtractorConfig) -> Outputs:
    schema = cfg.output_schema
    assert isinstance(schema, dict)  # noqa: S101 - checked by the config model
    validator = Draft202012Validator(schema)
    messages = [
        Message(
            "system",
            "Extract data from the user's text as JSON that matches this JSON Schema. "
            "Reply with the JSON only.\n" + json.dumps(schema),
        ),
        Message("user", inputs["text"]),
    ]
    # One retry with the error explained: models often fix a near-miss when told what was wrong.
    for attempt in (1, 2):
        reply = await complete(ctx, cfg, messages, json_mode=True)
        try:
            data = parse_json_reply(reply)
            error = next(iter(validator.iter_errors(data)), None)
            problem = None if error is None else error.message
        except ValueError as e:
            data, problem = None, f"not valid JSON ({e})"
        if problem is None:
            return {"data": data}
        await ctx.log(f"Reply did not match the schema: {problem}", "warning")
        if attempt == 2:
            raise NodeError(f"The model's JSON did not match the schema: {problem}")
        messages += [
            Message("assistant", reply),
            Message("user", f"That was not valid: {problem}. Reply with corrected JSON only."),
        ]
    raise AssertionError("unreachable")
