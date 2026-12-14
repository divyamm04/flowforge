"""Node type definitions: ports, config models and the rules for connecting them."""

from __future__ import annotations

import re
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from flowforge.schemas import Category, DataType, NodeSettings, NodeType, Port

VARIABLE_PATTERN = r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}"
_VARIABLE_RE = re.compile(VARIABLE_PATTERN)

# Input type -> output types it accepts. Widening only, except "any" outputs, which most
# inputs allow and which are checked when the flow runs.
ACCEPTS: dict[DataType, list[DataType]] = {
    "text": ["text", "number", "boolean", "any"],
    "number": ["number", "any"],
    "boolean": ["boolean", "any"],
    "json": ["json", "text", "number", "boolean", "document[]", "any"],
    "file": ["file", "any"],
    "document[]": ["document[]", "any"],
    "embedding[]": ["embedding[]", "any"],
    "collection": ["collection"],
    "any": [
        "text", "number", "boolean", "json", "file",
        "document[]", "embedding[]", "collection", "any",
    ],
}  # fmt: skip


def _title(name: str, _info: object) -> str:
    """Form label from the Python name: "system_prompt" becomes "System prompt"."""
    return name.replace("_", " ").capitalize()


# Filled by define(): node type -> the Pydantic model its config must match.
CONFIG_MODELS: dict[str, type[BaseModel]] = {}


class Config(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        field_title_generator=_title,
    )


class LLMConfig(Config):
    provider: str = Field(
        default="ollama",
        json_schema_extra={"enum": ["ollama", "gemini", "groq", "openai_compatible", "anthropic"]},
    )
    model: str = "llama3.2:3b"
    temperature: float = Field(default=0.7, ge=0, le=2)


def multiline(default: str, description: str | None = None) -> Any:
    return Field(
        default=default, description=description, json_schema_extra={"x-widget": "textarea"}
    )


def port(
    name: str,
    data_type: DataType,
    *,
    label: str | None = None,
    required: bool = True,
    multiple: bool = False,
    inner: bool = False,
) -> Port:
    return Port(
        name=name,
        label=label or name.replace("_", " ").capitalize(),
        data_type=data_type,
        required=required,
        multiple=multiple,
        inner=inner,
    )


def out(name: str, data_type: DataType, label: str | None = None, *, inner: bool = False) -> Port:
    return port(name, data_type, label=label, required=False, multiple=True, inner=inner)


def define(
    type_: str,
    category: Category,
    label: str,
    description: str,
    icon: str,
    config: type[Config],
    *,
    inputs: list[Port] | None = None,
    outputs: list[Port] | None = None,
    dynamic_inputs_from: str | None = None,
    container: bool = False,
    settings: NodeSettings | None = None,
    cacheable: bool = True,
) -> NodeType:
    CONFIG_MODELS[type_] = config
    return NodeType(
        type=type_,
        category=category,
        label=label,
        description=description,
        icon=icon,
        inputs=inputs or [],
        outputs=outputs or [],
        dynamic_inputs_from=dynamic_inputs_from,
        container=container,
        config_schema=config.model_json_schema(by_alias=True),
        default_config=config().model_dump(mode="json", by_alias=True),
        default_settings=settings or NodeSettings(),
        cacheable=cacheable,
    )


def template_variables(template: str) -> list[str]:
    """Variable names in order of first appearance."""
    return list(dict.fromkeys(_VARIABLE_RE.findall(template)))


def input_ports(node_type: NodeType, config: dict[str, Any]) -> list[Port]:
    """Static inputs followed by one port per template variable."""
    if node_type.dynamic_inputs_from is None:
        return node_type.inputs
    template = config.get(node_type.dynamic_inputs_from)
    names = template_variables(template) if isinstance(template, str) else []
    taken = {p.name for p in node_type.inputs}
    dynamic = [port(n, "any", label=n) for n in names if n not in taken]
    return [*node_type.inputs, *dynamic]


def can_connect(source: DataType, target: DataType) -> bool:
    return source in ACCEPTS[target]
