from flowforge.nodes.definitions import NODE_TYPES

REGISTRY = {n.type: n for n in NODE_TYPES}
if len(REGISTRY) != len(NODE_TYPES):
    raise RuntimeError("duplicate node type")

__all__ = ["NODE_TYPES", "REGISTRY"]
