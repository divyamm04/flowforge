from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel

from flowforge.schemas import NodeType

if TYPE_CHECKING:
    from flowforge.engine.context import NodeContext

Outputs = dict[str, Any]
"""Values keyed by output port. A port left out did not fire: its edges carry nothing."""

NodeImpl = Callable[["NodeContext", Mapping[str, Any], BaseModel], Awaitable[Outputs]]


@dataclass
class NodeRegistry:
    """Everything the engine knows about node types. Tests build their own."""

    types: dict[str, NodeType] = field(default_factory=dict)
    configs: dict[str, type[BaseModel]] = field(default_factory=dict)
    impls: dict[str, NodeImpl] = field(default_factory=dict)

    def add(self, node_type: NodeType, config: type[BaseModel], impl: NodeImpl | None) -> None:
        self.types[node_type.type] = node_type
        self.configs[node_type.type] = config
        if impl is not None:
            self.impls[node_type.type] = impl

    def copy(self) -> "NodeRegistry":
        return NodeRegistry(dict(self.types), dict(self.configs), dict(self.impls))
