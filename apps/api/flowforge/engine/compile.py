"""Turns a saved flow into a graph the scheduler can run, and lists everything that stops it.

Checks: known and implemented node types, valid config, every required input connected, port
types compatible, at most one edge into a single input, Loop boundaries respected, no cycles.
"""

from collections import defaultdict, deque
from dataclasses import dataclass, field

from pydantic import BaseModel, ValidationError

from flowforge.engine.registry import NodeRegistry
from flowforge.nodes.base import can_connect, input_ports
from flowforge.schemas import FlowDocument, NodeSettings, NodeType, Port, ValidationIssue


@dataclass(frozen=True)
class RunEdge:
    id: str
    index: int
    source: str
    source_port: str
    target: str
    target_port: str
    inner: bool
    """Touches a Loop's inner port, so it carries one value per item."""


@dataclass
class RunNode:
    id: str
    label: str
    type: NodeType
    config: BaseModel
    settings: NodeSettings
    inputs: list[Port]
    outputs: list[Port]
    scope: str | None
    """The Loop this node runs inside, or None. Frames are only visual and do not count."""

    @property
    def container(self) -> bool:
        return self.type.container


@dataclass
class CompiledFlow:
    nodes: dict[str, RunNode] = field(default_factory=dict)
    edges: list[RunEdge] = field(default_factory=list)


@dataclass
class CompileResult:
    flow: CompiledFlow | None
    issues: list[ValidationIssue]


def _config_message(error: ValidationError, model: type[BaseModel]) -> str:
    first = error.errors()[0]
    field_name = str(first["loc"][0]) if first["loc"] else ""
    info = model.model_fields.get(field_name)
    label = (info.title if info else None) or field_name.replace("_", " ").capitalize()
    message = str(first["msg"]).removeprefix("Value error, ")
    return f"{label}: {message}" if label else message


def compile_flow(doc: FlowDocument, registry: NodeRegistry) -> CompileResult:
    issues: list[ValidationIssue] = []

    def issue(code: str, message: str, *, node: str | None = None, edge: str | None = None) -> None:
        issues.append(ValidationIssue(code=code, message=message, node_id=node, edge_id=edge))

    if not doc.nodes:
        issue("empty", "Add a node to run this flow")
        return CompileResult(None, issues)

    by_id = {n.id: n for n in doc.nodes}
    flow = CompiledFlow()
    for node in doc.nodes:
        node_type = registry.types.get(node.type)
        if node_type is None:
            issue("unknown_type", f"Unknown node type {node.type}", node=node.id)
            continue
        if not node_type.container and node.type not in registry.impls:
            issue("not_implemented", f"{node_type.label} cannot run yet", node=node.id)
        model = registry.configs[node.type]
        try:
            config = model.model_validate(node.config)
        except ValidationError as e:
            issue("invalid_config", _config_message(e, model), node=node.id)
            continue
        parent = by_id.get(node.parent_id) if node.parent_id else None
        parent_type = registry.types.get(parent.type) if parent else None
        scope = parent.id if parent and parent_type and parent_type.container else None
        if scope and node_type.container:
            issue("nested_loop", "A Loop cannot run inside another Loop", node=node.id)
        flow.nodes[node.id] = RunNode(
            id=node.id,
            label=node_type.label,
            type=node_type,
            config=config,
            settings=node.settings or node_type.default_settings,
            inputs=input_ports(node_type, node.config),
            outputs=node_type.outputs,
            scope=scope,
        )

    incoming: dict[tuple[str, str], int] = defaultdict(int)
    for index, edge in enumerate(doc.edges):
        source = flow.nodes.get(edge.source)
        target = flow.nodes.get(edge.target)
        if source is None or target is None:
            continue  # the node already has an issue
        output = next((p for p in source.outputs if p.name == edge.source_port), None)
        input_ = next((p for p in target.inputs if p.name == edge.target_port), None)
        if output is None or input_ is None:
            missing = edge.source_port if output is None else edge.target_port
            issue("missing_port", f"Port {missing} no longer exists", edge=edge.id)
            continue
        if not can_connect(output.data_type, input_.data_type):
            issue(
                "type_mismatch",
                f"{input_.label} needs {input_.data_type}, not {output.data_type}",
                edge=edge.id,
            )
        from_scope = source.id if output.inner else source.scope
        to_scope = target.id if input_.inner else target.scope
        if from_scope != to_scope:
            issue("crosses_loop", "Connections cannot cross a Loop boundary", edge=edge.id)
            continue
        incoming[(target.id, input_.name)] += 1
        if incoming[(target.id, input_.name)] == 2 and not input_.multiple:
            issue("too_many_inputs", f"{input_.label} takes one connection", node=target.id)
        flow.edges.append(
            RunEdge(
                id=edge.id,
                index=index,
                source=edge.source,
                source_port=edge.source_port,
                target=edge.target,
                target_port=edge.target_port,
                inner=output.inner or input_.inner,
            )
        )

    for run_node in flow.nodes.values():
        for p in run_node.inputs:
            if p.required and incoming[(run_node.id, p.name)] == 0:
                issue("missing_input", f"{p.label} needs a connection", node=run_node.id)

    for node_id in _nodes_in_cycles(flow):
        issue("cycle", "This node is part of a loop of connections", node=node_id)

    return CompileResult(None if issues else flow, issues)


def _nodes_in_cycles(flow: CompiledFlow) -> list[str]:
    """Kahn's algorithm over the outer edges. Whatever never reaches in-degree 0 is in a cycle.

    Inner edges are left out: a Loop's item and result ports start and end each iteration, so
    item -> child -> result is not a cycle.
    """
    indegree = dict.fromkeys(flow.nodes, 0)
    after: dict[str, list[str]] = defaultdict(list)
    for e in flow.edges:
        if not e.inner:
            indegree[e.target] += 1
            after[e.source].append(e.target)
    queue = deque(n for n, d in indegree.items() if d == 0)
    while queue:
        node = queue.popleft()
        for nxt in after[node]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)
    return [n for n, d in indegree.items() if d > 0]
