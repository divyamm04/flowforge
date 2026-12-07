"""Builds flows compactly and runs them with a test registry and fake time."""

import asyncio
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import JsonValue

from flowforge.engine.compile import compile_flow
from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError, TransientError
from flowforge.engine.registry import NodeRegistry, Outputs
from flowforge.engine.scheduler import Budget, EngineOptions, RunResult, run_flow
from flowforge.nodes.base import Config, define, out, port
from flowforge.nodes.registry import default_registry
from flowforge.providers.base import LLMProvider, ProviderRegistry
from flowforge.schemas import FlowDocument, NodeSettings, RunEvent


class ProbeConfig(Config):
    delay: float = 0
    fail: Literal["none", "transient", "error", "crash"] = "none"
    fail_times: int = 99
    value: JsonValue = None


@dataclass
class ProbeStats:
    """Counts what probe nodes did, to check parallelism and retries."""

    active: int = 0
    max_active: int = 0
    calls: dict[str, int] = field(default_factory=dict)
    started_at: dict[str, float] = field(default_factory=dict)
    finished_at: dict[str, float] = field(default_factory=dict)


STATS = ProbeStats()


async def probe(ctx: NodeContext, inputs: Mapping[str, Any], cfg: Any) -> Outputs:
    assert isinstance(cfg, ProbeConfig)
    STATS.calls[ctx.node_id] = STATS.calls.get(ctx.node_id, 0) + 1
    STATS.active += 1
    STATS.max_active = max(STATS.max_active, STATS.active)
    STATS.started_at[ctx.node_id] = time.monotonic()
    try:
        await asyncio.sleep(cfg.delay)
        if cfg.fail != "none" and STATS.calls[ctx.node_id] <= cfg.fail_times:
            if cfg.fail == "transient":
                raise TransientError("503 Service Unavailable")
            if cfg.fail == "error":
                raise NodeError("probe refused")
            raise RuntimeError("probe crashed")
        return {"out": cfg.value if cfg.value is not None else inputs.get("in", ctx.node_id)}
    finally:
        STATS.active -= 1
        STATS.finished_at[ctx.node_id] = time.monotonic()


PROBE = define(
    "probe",
    "data",
    "Probe",
    "Test node",
    "Type",
    ProbeConfig,
    inputs=[port("in", "any", required=False, multiple=True)],
    outputs=[out("out", "any")],
    settings=NodeSettings(timeout_seconds=5),
)


def registry() -> NodeRegistry:
    r = default_registry()
    r.add(PROBE, ProbeConfig, probe)
    return r


def node(node_id: str, type_: str, *, parent: str | None = None, **config: Any) -> dict[str, Any]:
    settings = config.pop("settings", None)
    return {
        "id": node_id,
        "type": type_,
        "position": {"x": 0, "y": 0},
        "config": config,
        "parentId": parent,
        "settings": settings,
    }


def flow(nodes: Sequence[dict[str, Any]], edges: Sequence[str]) -> FlowDocument:
    """Edges are written "source.port > target.port"."""
    parsed = []
    for i, spec in enumerate(edges):
        left, right = (s.strip() for s in spec.split(">"))
        source, source_port = left.split(".")
        target, target_port = right.split(".")
        parsed.append(
            {
                "id": f"e{i}",
                "source": source,
                "sourcePort": source_port,
                "target": target,
                "targetPort": target_port,
            }
        )
    return FlowDocument.model_validate({"name": "test", "nodes": nodes, "edges": parsed})


class Recorder:
    def __init__(self) -> None:
        self.events: list[RunEvent] = []

    async def __call__(self, event: RunEvent) -> None:
        self.events.append(event)

    def of(self, type_: str, node_id: str | None = None) -> list[RunEvent]:
        return [
            e for e in self.events if e.type == type_ and (node_id is None or e.node_id == node_id)
        ]

    def status(self, node_id: str) -> str:
        terminal = {"node_succeeded", "node_failed", "node_skipped", "node_cancelled"}
        found = [e.type for e in self.events if e.node_id == node_id and e.type in terminal]
        return found[-1].removeprefix("node_") if found else "none"


@dataclass
class Harness:
    providers: Sequence[LLMProvider] = ()
    max_concurrency: int = 8
    budget: Budget = field(default_factory=Budget)
    sleeps: list[float] = field(default_factory=list)
    recorder: Recorder = field(default_factory=Recorder)

    def options(self) -> EngineOptions:
        async def fake_sleep(seconds: float) -> None:
            self.sleeps.append(seconds)

        return EngineOptions(
            registry=registry(),
            providers=ProviderRegistry(self.providers),
            max_concurrency=self.max_concurrency,
            budget=self.budget,
            sleep=fake_sleep,
            random=lambda: 1.0,
        )

    async def run(self, doc: FlowDocument) -> RunResult:
        compiled = compile_flow(doc, registry())
        assert compiled.flow is not None, compiled.issues
        return await run_flow(
            compiled.flow, run_id="run", sink=self.recorder, options=self.options()
        )
