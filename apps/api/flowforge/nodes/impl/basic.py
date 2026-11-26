"""Nodes that compute locally: inputs, templates, JSON, branching, merging, splitting, outputs."""

from collections.abc import Mapping
from typing import Any

from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError
from flowforge.engine.registry import Outputs
from flowforge.engine.values import to_text
from flowforge.nodes.definitions import (
    IfElseConfig,
    JsonOutputConfig,
    JsonPathConfig,
    ManualTriggerConfig,
    MergeConfig,
    TemplateConfig,
    TextInputConfig,
    TextOutputConfig,
    TextSplitterConfig,
)
from flowforge.nodes.impl.common import implements, render
from flowforge.nodes.impl.jsonpath import select
from flowforge.nodes.impl.splitter import split_text


@implements("text_input", TextInputConfig)
async def text_input(ctx: NodeContext, inputs: Mapping[str, Any], cfg: TextInputConfig) -> Outputs:
    return {"text": cfg.text}


@implements("manual_trigger", ManualTriggerConfig)
async def manual_trigger(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: ManualTriggerConfig
) -> Outputs:
    return {"payload": cfg.payload}


@implements("template", TemplateConfig)
async def template(ctx: NodeContext, inputs: Mapping[str, Any], cfg: TemplateConfig) -> Outputs:
    return {"text": render(cfg.template, inputs)}


@implements("json_path", JsonPathConfig)
async def json_path(ctx: NodeContext, inputs: Mapping[str, Any], cfg: JsonPathConfig) -> Outputs:
    return {"value": select(inputs["json"], cfg.path)}


@implements("merge", MergeConfig)
async def merge(ctx: NodeContext, inputs: Mapping[str, Any], cfg: MergeConfig) -> Outputs:
    values: list[Any] = list(inputs["values"])
    if cfg.mode == "concat":
        values = [x for v in values for x in (v if isinstance(v, list) else [v])]
    return {"list": values, "text": cfg.separator.join(to_text(v) for v in values)}


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value)
    try:
        return float(str(value))
    except ValueError:
        return None


def _truthy(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() not in {"", "false", "0", "no", "null"}
    return bool(value)


def evaluate(subject: Any, operator: str, compare_to: str) -> bool:
    left, right = _number(subject), _number(compare_to)
    match operator:
        case "equals" | "not_equals":
            same = (
                left == right
                if left is not None and right is not None
                else (to_text(subject).strip() == compare_to.strip())
            )
            return same if operator == "equals" else not same
        case "contains":
            if isinstance(subject, list):
                return any(to_text(v) == compare_to for v in subject)
            return compare_to in to_text(subject)
        case "greater_than" | "less_than":
            if left is None or right is None:
                raise NodeError(
                    f"Cannot compare {to_text(subject)!r} with {compare_to!r} as numbers"
                )
            return left > right if operator == "greater_than" else left < right
        case _:
            return _truthy(subject)


@implements("if_else", IfElseConfig)
async def if_else(ctx: NodeContext, inputs: Mapping[str, Any], cfg: IfElseConfig) -> Outputs:
    subject = inputs.get("condition", inputs["value"])
    result = evaluate(subject, cfg.operator, cfg.compare_to)
    await ctx.log(f"Condition is {str(result).lower()}")
    # Only the taken side fires; the other side's edges carry nothing and its nodes are skipped.
    return {"true" if result else "false": inputs["value"]}


@implements("text_splitter", TextSplitterConfig)
async def text_splitter(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: TextSplitterConfig
) -> Outputs:
    text: str = inputs["text"]
    spans = split_text(text, cfg.chunk_size, cfg.chunk_overlap)
    documents = [
        {"text": text[start:end], "metadata": {"index": i, "start": start, "end": end}}
        for i, (start, end) in enumerate(spans)
    ]
    await ctx.log(f"Split {len(text)} characters into {len(documents)} chunks")
    return {"documents": documents}


@implements("text_output", TextOutputConfig)
async def text_output(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: TextOutputConfig
) -> Outputs:
    # Output nodes have no ports; "value" is kept as the run's result.
    return {"value": inputs["text"]}


@implements("json_output", JsonOutputConfig)
async def json_output(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: JsonOutputConfig
) -> Outputs:
    return {"value": inputs["json"]}
