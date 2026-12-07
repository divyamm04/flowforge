from flowforge.engine.registry import NodeRegistry
from flowforge.nodes import NODE_TYPES
from flowforge.nodes.base import CONFIG_MODELS
from flowforge.nodes.impl import basic, file_upload, llm, vectors, web  # noqa: F401 - importing registers implementations
from flowforge.nodes.impl.common import IMPLEMENTATIONS


def default_registry() -> NodeRegistry:
    registry = NodeRegistry()
    for node_type in NODE_TYPES:
        registry.add(node_type, CONFIG_MODELS[node_type.type], IMPLEMENTATIONS.get(node_type.type))
    return registry
