"""Wire models shared with the frontend.

`flowforge.export_schemas` turns these into JSON Schema, from which the TypeScript types
in packages/shared are generated. Do not hand-write the TypeScript equivalents.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, JsonValue, model_validator
from pydantic.alias_generators import to_camel

DataType = Literal[
    "text", "number", "boolean", "json", "file", "document[]", "embedding[]", "collection", "any"
]
Category = Literal["input", "ai", "data", "logic", "tool", "output"]

MAX_NODES = 500
MAX_EDGES = 2000
MAX_FRAMES = 100


def _as_utc(value: datetime) -> datetime:
    """SQLite drops tzinfo. Stored values are always UTC, so restore it."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


UtcDatetime = Annotated[datetime, AfterValidator(_as_utc)]


class Wire(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        from_attributes=True,
        json_schema_serialization_defaults_required=True,
    )


class Port(Wire):
    name: str
    label: str
    data_type: DataType
    required: bool = False
    multiple: bool = False
    inner: bool = Field(
        default=False, description="Sits on a container's inner edge and connects to its children"
    )


class NodeType(Wire):
    type: str
    category: Category
    label: str
    description: str
    icon: str = Field(description="Lucide icon name")
    inputs: list[Port] = []
    outputs: list[Port] = []
    dynamic_inputs_from: str | None = Field(
        default=None,
        description="Config key whose {{variables}} each become a required input port",
    )
    container: bool = Field(default=False, description="Node holds a nested subgraph")
    config_schema: dict[str, Any] = {}
    default_config: dict[str, JsonValue] = {}


class Position(Wire):
    x: float
    y: float


class Viewport(Wire):
    x: float = 0
    y: float = 0
    zoom: float = Field(default=1, gt=0)


class Size(Wire):
    width: float = Field(gt=0, le=10_000)
    height: float = Field(gt=0, le=10_000)


class FlowNode(Wire):
    id: str = Field(min_length=1, max_length=64)
    type: str = Field(min_length=1, max_length=64)
    position: Position = Field(description="Relative to the parent when parent_id is set")
    config: dict[str, JsonValue] = {}
    parent_id: str | None = Field(default=None, description="A frame or a container node")
    size: Size | None = Field(default=None, description="Set for container nodes")


class FlowFrame(Wire):
    """A labelled box around nodes. Visual only: it is never executed."""

    id: str = Field(min_length=1, max_length=64)
    label: str = Field(default="", max_length=120)
    position: Position
    size: Size


class FlowEdge(Wire):
    id: str = Field(min_length=1, max_length=64)
    source: str
    source_port: str
    target: str
    target_port: str


class FlowDocument(Wire):
    """A flow as edited. Drafts may be incomplete, so only referential integrity is enforced.

    Port types, required inputs and cycles are checked when the flow is run.
    """

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    nodes: list[FlowNode] = Field(default=[], max_length=MAX_NODES)
    edges: list[FlowEdge] = Field(default=[], max_length=MAX_EDGES)
    frames: list[FlowFrame] = Field(default=[], max_length=MAX_FRAMES)
    viewport: Viewport = Viewport()

    @model_validator(mode="after")
    def _check_references(self) -> Self:
        node_ids = {n.id for n in self.nodes}
        frame_ids = {f.id for f in self.frames}
        if len(node_ids | frame_ids) != len(self.nodes) + len(self.frames):
            raise ValueError("node and frame ids must be unique")
        parents = {n.id: n.parent_id for n in self.nodes}
        for node in self.nodes:
            parent = node.parent_id
            if parent is None or parent in frame_ids:
                continue
            if parent not in node_ids:
                raise ValueError(f"node {node.id} has a missing parent")
            if parents[parent] is not None and parents[parent] not in frame_ids:
                raise ValueError(f"node {node.id} is nested more than one container deep")
        if len({e.id for e in self.edges}) != len(self.edges):
            raise ValueError("edge ids must be unique")
        for edge in self.edges:
            if edge.source not in node_ids or edge.target not in node_ids:
                raise ValueError(f"edge {edge.id} references a missing node")
        return self


class FlowUpdate(FlowDocument):
    expected_version: int = Field(ge=1, description="Version the client last loaded")
    checkpoint: bool = Field(
        default=False, description="Always keep this save in version history (explicit saves)"
    )


class Flow(FlowDocument):
    id: str
    version: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class FlowSummary(Wire):
    id: str
    name: str
    description: str
    version: int
    updated_at: UtcDatetime


class FlowVersionSummary(Wire):
    """A checkpoint in a flow's history. Versions are sparse: not every autosave is kept."""

    version: int
    created_at: UtcDatetime
