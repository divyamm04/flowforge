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


class NodeSettings(Wire):
    """How the engine runs a node. Not part of the node's own config."""

    max_attempts: int = Field(default=1, ge=1, le=5, description="Tries for transient errors")
    backoff_seconds: float = Field(
        default=1.0, ge=0, le=60, description="First retry delay; doubles each retry"
    )
    timeout_seconds: float = Field(default=60, gt=0, le=600, description="Per attempt")
    cache: bool = Field(
        default=False,
        description="Reuse the output of an earlier run with the same config and inputs",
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
    default_settings: NodeSettings = NodeSettings()
    cacheable: bool = Field(
        default=True, description="False for nodes with side effects, which must always run"
    )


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
    settings: NodeSettings | None = Field(default=None, description="None uses the type's defaults")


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


class RunLimits(Wire):
    """A flow's own limits for each run. None uses the server's default (see Spending)."""

    max_tokens: int | None = Field(default=None, ge=1, le=100_000_000)
    max_cost: float | None = Field(default=None, gt=0, le=10_000_000, description="Rupees")


class Flow(FlowDocument):
    id: str
    version: int
    limits: RunLimits = RunLimits()
    created_at: UtcDatetime
    updated_at: UtcDatetime
    example: bool = False
    can_edit: bool = Field(default=True, description="False for examples and others' flows")


class FlowSummary(Wire):
    id: str
    name: str
    description: str
    version: int
    updated_at: UtcDatetime
    example: bool = False


class User(Wire):
    id: str
    login: str
    name: str
    avatar_url: str


class Me(Wire):
    """Who is using the app. In local mode there is no sign-in and the user is always set."""

    mode: Literal["local", "github"]
    user: User | None


class TemplateSummary(Wire):
    id: str
    name: str
    description: str
    node_count: int


class ApiKey(Wire):
    id: str
    prefix: str
    created_at: UtcDatetime
    last_used_at: UtcDatetime | None = None


class ApiKeyCreated(ApiKey):
    key: str = Field(description="Shown once. Only a hash is stored.")


class PublicRunRequest(Wire):
    inputs: dict[str, JsonValue] = Field(
        default={},
        description="Text Input or Manual Trigger node id -> the value to use for this run",
    )


class PublicRunResult(Wire):
    run_id: str
    status: str
    outputs: dict[str, JsonValue] = Field(
        default={}, description="Output node id -> the value it received"
    )
    error: str | None = None


class ValidationIssue(Wire):
    """Something that stops a flow from running, pinned to a node or edge when possible."""

    code: str
    message: str
    node_id: str | None = None
    edge_id: str | None = None


class ValidationResult(Wire):
    issues: list[ValidationIssue]


EventType = Literal[
    "run_started",
    "node_queued",
    "node_started",
    "node_token",
    "node_log",
    "node_retrying",
    "node_succeeded",
    "node_failed",
    "node_skipped",
    "node_cancelled",
    "node_cached",
    "edge_data",
    "run_finished",
]


class RunEvent(Wire):
    """One step of a run. Streamed to the browser and stored, so a run can be replayed."""

    run_id: str
    seq: int = Field(description="Increases by one per event within a run")
    ts: float = Field(description="Unix time in seconds")
    type: EventType
    node_id: str | None = None
    edge_id: str | None = None
    payload: dict[str, JsonValue] = {}


class FileInfo(Wire):
    """An uploaded file. Its text was extracted at upload; `chars` counts it."""

    id: str
    name: str
    content_type: str
    size: int
    chars: int
    preview: str = Field(description="The start of the extracted text")
    created_at: UtcDatetime


class ProviderInfo(Wire):
    """An LLM provider as the editor offers it. Models are listed only for set-up providers."""

    name: str
    label: str
    configured: bool
    models: list[str]
    default_model: str
    setup_hint: str


class RunCreated(Wire):
    run_id: str


class Spending(Wire):
    """Spend in the last 24 hours, and the limits that apply. None means no limit."""

    tokens: int
    cost: float = Field(description="Rupees")
    runs: int = Field(description="Finished runs, including those of deleted flows")
    daily_token_limit: int | None
    daily_cost_limit: float | None
    run_token_limit: int | None = Field(description="For flows that set no limit of their own")
    run_cost_limit: float | None


RunState = Literal["queued", "running", "succeeded", "failed", "cancelled"]


class RunSummary(Wire):
    """A run as listed in a flow's history. Its events replay through /runs/{id}/events."""

    id: str
    flow_id: str
    flow_version: int
    status: RunState
    error: str | None = None
    duration_ms: int | None = None
    tokens_in: int = 0
    tokens_out: int = 0
    cost: float = 0.0
    created_at: UtcDatetime
    started_at: UtcDatetime | None = None
    finished_at: UtcDatetime | None = None
    label: str | None = Field(default=None, description="Set for re-runs, such as 'Re-ran LLM'")


class RerunRequest(Wire):
    node_id: str
    downstream: bool = Field(default=False, description="Also re-run everything after the node")


class NodeResult(Wire):
    """What one node received and produced in a run. Loop children have one per item."""

    iteration: int | None = None
    status: str
    inputs: dict[str, JsonValue] = {}
    outputs: dict[str, JsonValue] = {}
    error: str | None = None
    cached: bool = False


class NodeLog(Wire):
    ts: float
    level: str
    message: str
    iteration: int | None = None


class NodeAttempt(Wire):
    attempt: int
    error: str
    delay_seconds: float


class NodeInspection(Wire):
    """Everything the inspector shows for one node of one run."""

    node_id: str
    results: list[NodeResult]
    logs: list[NodeLog]
    retries: list[NodeAttempt]
    queued_at: float | None = None
    started_at: float | None = None
    finished_at: float | None = None
    tokens_in: int = 0
    tokens_out: int = 0
    cost: float = 0.0


class FlowVersionSummary(Wire):
    """A checkpoint in a flow's history. Versions are sparse: not every autosave is kept."""

    version: int
    created_at: UtcDatetime
