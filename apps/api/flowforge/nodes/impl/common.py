import json
import re
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, TypeVar

from pydantic import BaseModel

from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError
from flowforge.engine.registry import NodeImpl, Outputs
from flowforge.engine.values import to_text
from flowforge.nodes.base import VARIABLE_PATTERN

IMPLEMENTATIONS: dict[str, NodeImpl] = {}

_VARIABLE_RE = re.compile(VARIABLE_PATTERN)

C = TypeVar("C", bound=BaseModel)


def implements(
    node_type: str, config: type[C]
) -> Callable[
    [Callable[[NodeContext, Mapping[str, Any], C], Awaitable[Outputs]]],
    Callable[[NodeContext, Mapping[str, Any], C], Awaitable[Outputs]],
]:
    """Registers an implementation, checking that the engine passes it the right config type."""

    def register(
        fn: Callable[[NodeContext, Mapping[str, Any], C], Awaitable[Outputs]],
    ) -> Callable[[NodeContext, Mapping[str, Any], C], Awaitable[Outputs]]:
        async def run(ctx: NodeContext, inputs: Mapping[str, Any], cfg: BaseModel) -> Outputs:
            if not isinstance(cfg, config):
                raise TypeError(f"{node_type} expected {config.__name__}, got {type(cfg).__name__}")
            return await fn(ctx, inputs, cfg)

        IMPLEMENTATIONS[node_type] = run
        return fn

    return register


def render(template: str, values: Mapping[str, Any]) -> str:
    """Replaces each {{name}} with its input. Objects and lists are written as JSON."""

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in values:
            raise NodeError(f"Nothing arrived for {{{{{name}}}}}")
        return to_text(values[name])

    return _VARIABLE_RE.sub(replace, template)


def parse_json_reply(text: str) -> Any:
    """Finds the JSON in a model reply, which may be wrapped in prose or a ``` block."""
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        raise ValueError("no JSON object in the reply")
    value, _ = json.JSONDecoder().raw_decode(text[start:])
    return value
