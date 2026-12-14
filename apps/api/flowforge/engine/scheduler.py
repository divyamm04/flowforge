"""Runs a compiled flow.

Scheduling is Kahn's topological sort, run concurrently: every node counts the incoming edges it
is still waiting for, and the moment that count reaches zero it starts as its own asyncio task. All
state changes happen in one coroutine that waits on whichever task finishes next, so no locks are
needed. A semaphore caps how many nodes do work at once.

An edge either delivers a value or is dead: its source failed, was skipped, or did not produce that
output (the untaken side of an If/Else). A node is skipped when a required input got nothing, or
when none of its connections delivered anything. Skips spread down the branch, while a Merge runs
as long as one input arrives.
"""

import asyncio
import hashlib
import json
import logging
import random
import time
from collections import defaultdict
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from flowforge.engine.compile import CompiledFlow, RunEdge, RunNode
from flowforge.engine.context import NodeContext, Usage
from flowforge.engine.errors import LimitReached, NodeError, TransientError
from flowforge.engine.registry import NodeRegistry
from flowforge.engine.values import coerce, preview, size_of
from flowforge.providers.base import ProviderRegistry
from flowforge.schemas import EventType, RunEvent

logger = logging.getLogger(__name__)

EventSink = Callable[[RunEvent], Awaitable[None]]
Status = Literal["succeeded", "failed", "skipped", "cancelled"]
RunStatus = Literal["succeeded", "failed", "cancelled"]

MAX_BACKOFF_SECONDS = 30.0
MAX_RETRY_AFTER_SECONDS = 60.0


_WALL_START = time.time()
_PERF_START = time.perf_counter()


def precise_time() -> float:
    """Unix time with sub-millisecond resolution. time.time() can advance in steps of a
    millisecond or more (as on Windows), which gave a fast run's events identical timestamps and
    flattened their replay."""
    return _WALL_START + (time.perf_counter() - _PERF_START)


@dataclass
class EngineOptions:
    registry: NodeRegistry
    providers: ProviderRegistry
    budget: "Budget" = field(default_factory=lambda: Budget())
    max_concurrency: int = 8
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
    random: Callable[[], float] = random.random
    clock: Callable[[], float] = field(default_factory=lambda: precise_time)
    on_result: Callable[["NodeResult"], Awaitable[None]] | None = None
    """Called with each node's inputs and outputs, so they can be stored for the inspector."""
    cache: "ResultCache | None" = None
    seed: dict[str, dict[str, Any]] = field(default_factory=dict)
    """Outputs from an earlier run, used instead of running these top-level nodes (re-runs)."""
    rerun: set[str] | None = None
    """When set, top-level nodes outside it that are not seeded are skipped (re-runs)."""


@dataclass
class NodeResult:
    node_id: str
    iteration: int | None
    status: str
    inputs: dict[str, Any]
    outputs: dict[str, Any]
    error: str | None
    cached: bool


class ResultCache(Protocol):
    async def get(self, key: str) -> dict[str, Any] | None: ...
    async def put(self, key: str, outputs: dict[str, Any]) -> None: ...


# Bump to invalidate every cached result, for example when node implementations change.
CACHE_VERSION = 1


def cache_key(node: RunNode, inputs: Mapping[str, Any]) -> str:
    """Same node type, config and inputs give the same key, so the same output can be reused."""
    payload = {
        "v": CACHE_VERSION,
        "type": node.type.type,
        "config": node.config.model_dump(mode="json"),
        "inputs": inputs,
    }
    text = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(text.encode()).hexdigest()


@dataclass(frozen=True)
class Budget:
    """Most a run may spend; None means no limit. The messages replace the default wording, for
    limits that are not the run's own, such as a daily one."""

    max_tokens: int | None = None
    max_cost: float | None = None
    tokens_message: str | None = None
    cost_message: str | None = None

    def tokens_reached(self) -> str:
        return self.tokens_message or f"Stopped at this run's limit of {self.max_tokens:,} tokens"

    def exceeded(self, usage: Usage) -> str | None:
        tokens = usage.tokens_in + usage.tokens_out
        if self.max_tokens is not None and tokens > self.max_tokens:
            return self.tokens_reached()
        if self.max_cost is not None and usage.cost > self.max_cost:
            return self.cost_message or f"Stopped at this run's limit of ₹{self.max_cost:g}"
        return None


@dataclass
class Outcome:
    status: Status
    outputs: dict[str, Any] = field(default_factory=dict)
    reason: str | None = None


@dataclass
class RunResult:
    status: RunStatus
    outcomes: dict[str, Outcome]
    usage: Usage


class _Engine:
    """State shared by one run: options, the event counter, the concurrency limit, totals."""

    def __init__(self, flow: CompiledFlow, run_id: str, sink: EventSink, options: EngineOptions):
        self.flow = flow
        self.run_id = run_id
        self.sink = sink
        self.options = options
        self.semaphore = asyncio.Semaphore(options.max_concurrency)
        self.seq = 0
        self.usage = Usage()
        self.contexts: set[NodeContext] = set()
        self.limit_error: str | None = None
        self.failed = False

    async def emit(
        self,
        type_: EventType,
        *,
        node_id: str | None = None,
        edge_id: str | None = None,
        **payload: Any,
    ) -> None:
        self.seq += 1
        await self.sink(
            RunEvent(
                run_id=self.run_id,
                seq=self.seq,
                ts=self.options.clock(),
                type=type_,
                node_id=node_id,
                edge_id=edge_id,
                payload=payload,
            )
        )

    def check_limits(self) -> None:
        """Raises LimitReached when spend so far, with what running nodes have streamed, is past
        the budget. Once reached, every later check fails too, so parallel nodes stop as well."""
        if self.limit_error is None:
            spent = Usage(self.usage.tokens_in, self.usage.tokens_out, self.usage.cost)
            for ctx in self.contexts:
                spent.tokens_in += ctx.reserved.tokens_in
                spent.tokens_out += ctx.reserved.tokens_out
                spent.cost += ctx.reserved.cost
            self.limit_error = self.options.budget.exceeded(spent)
        if self.limit_error is not None:
            raise LimitReached(self.limit_error)

    def tokens_left(self) -> int | None:
        """Tokens the budget still allows, counting what running nodes have streamed."""
        budget = self.options.budget.max_tokens
        if budget is None:
            return None
        spent = self.usage.tokens_in + self.usage.tokens_out
        spent += sum(c.reserved.tokens_in + c.reserved.tokens_out for c in self.contexts)
        return max(0, budget - spent)

    def reach_token_limit(self) -> LimitReached:
        """For a reply the provider cut off at the tokens the budget had left."""
        if self.limit_error is None:
            self.limit_error = self.options.budget.tokens_reached()
        return LimitReached(self.limit_error)

    def cache_key_for(self, node: RunNode, inputs: Mapping[str, Any]) -> str | None:
        cacheable = node.settings.cache and node.type.cacheable and not node.container
        return cache_key(node, inputs) if cacheable and self.options.cache else None

    async def cached(self, key: str | None) -> dict[str, Any] | None:
        if key is None or self.options.cache is None:
            return None
        try:
            return await self.options.cache.get(key)
        except Exception:
            logger.exception("cache lookup failed; running the node instead")
            return None

    async def record(
        self, node: RunNode, inputs: dict[str, Any], outcome: "Outcome", iteration: int | None
    ) -> None:
        if outcome.status not in ("succeeded", "failed"):
            return
        fresh = outcome.status == "succeeded" and outcome.reason is None
        key = self.cache_key_for(node, inputs) if fresh else None
        if key and self.options.cache:
            try:
                await self.options.cache.put(key, outcome.outputs)
            except Exception:
                logger.exception("could not store %s in the cache", node.id)
        if self.options.on_result:
            await self.options.on_result(
                NodeResult(
                    node_id=node.id,
                    iteration=iteration,
                    status=outcome.status,
                    inputs=inputs,
                    outputs=outcome.outputs,
                    error=outcome.reason if outcome.status == "failed" else None,
                    cached=outcome.reason in ("cached", "reused"),
                )
            )

    def backoff(self, node: RunNode, attempt: int) -> float:
        """Exponential backoff with jitter, so parallel retries do not all arrive together."""
        base = min(MAX_BACKOFF_SECONDS, node.settings.backoff_seconds * 2.0 ** (attempt - 1))
        return round(base * (0.5 + self.options.random() / 2), 3)

    async def run_node(
        self, node: RunNode, inputs: Mapping[str, Any], iteration: int | None
    ) -> Outcome:
        impl = self.options.registry.impls[node.type.type]
        extra: dict[str, Any] = {} if iteration is None else {"iteration": iteration}
        started = time.monotonic()
        attempts = node.settings.max_attempts
        for attempt in range(1, attempts + 1):
            ctx = NodeContext(self, node.id, attempt, iteration)
            self.contexts.add(ctx)
            try:
                # The slot is held only while working, never while waiting to retry.
                async with self.semaphore:
                    if attempt == 1:
                        await self.emit("node_started", node_id=node.id, **extra)
                    async with asyncio.timeout(node.settings.timeout_seconds):
                        outputs = await impl(ctx, inputs, node.config)
                await ctx.flush()
            except (TransientError, TimeoutError) as exc:
                await ctx.flush()
                self._add_usage(ctx.usage)
                error = (
                    f"Timed out after {node.settings.timeout_seconds:g}s"
                    if isinstance(exc, TimeoutError)
                    else str(exc)
                )
                if attempt < attempts:
                    delay = self.backoff(node, attempt)
                    asked = getattr(exc, "retry_after", None)
                    if asked is not None:
                        # A rate limit says when to come back; sooner would fail again.
                        delay = max(delay, min(MAX_RETRY_AFTER_SECONDS, asked))
                    await self.emit(
                        "node_retrying",
                        node_id=node.id,
                        attempt=attempt,
                        delaySeconds=delay,
                        error=error,
                        **extra,
                    )
                    await self.options.sleep(delay)
                    continue
                return await self._fail(node, error, attempt, extra)
            except NodeError as exc:
                await ctx.flush()
                self._add_usage(ctx.usage)
                return await self._fail(node, str(exc), attempt, extra)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("node %s crashed", node.id)
                self._add_usage(ctx.usage)
                return await self._fail(
                    node, f"Unexpected {type(exc).__name__}: {exc}", attempt, extra
                )
            finally:
                # Its estimate gives way to the usage the node reported (added above or below).
                self.contexts.discard(ctx)
            self._add_usage(ctx.usage)
            await self.emit(
                "node_succeeded",
                node_id=node.id,
                attempt=attempt,
                durationMs=round((time.monotonic() - started) * 1000),
                outputs={k: preview(v) for k, v in outputs.items()},
                tokensIn=ctx.usage.tokens_in,
                tokensOut=ctx.usage.tokens_out,
                cost=round(ctx.usage.cost, 6),
                **extra,
            )
            return Outcome("succeeded", outputs)
        raise AssertionError("unreachable")

    async def run_loop(
        self, node: RunNode, inputs: Mapping[str, Any], iteration: int | None
    ) -> Outcome:
        """Runs the Loop's children once per item, a few items at a time, keeping item order."""
        items = inputs["items"]
        if not isinstance(items, list):
            return await self._fail(node, "Items needs a list", 1, {})
        await self.emit("node_started", node_id=node.id, items=len(items))
        started = time.monotonic()
        limit = asyncio.Semaphore(getattr(node.config, "concurrency", 1))

        stopped = False

        async def one(index: int, item: Any) -> _ScopeRun | None:
            nonlocal stopped
            async with limit:
                if stopped:
                    return None
                scope = _ScopeRun(self, node.id, index, item)
                await scope.run()
                # Set while still holding the slot, so no waiting item starts after a failure.
                stopped = stopped or scope.failed
                return scope

        tasks = [asyncio.create_task(one(i, item)) for i, item in enumerate(items)]
        try:
            # Stop at the first failed item: the Loop fails anyway, so the rest is wasted work.
            for next_done in asyncio.as_completed(tasks):
                done = await next_done
                if done is not None and done.failed:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    return await self._fail(
                        node, f"Item {done.iteration} failed: {done.failure}", 1, {}
                    )
        finally:
            for task in tasks:
                task.cancel()
        scopes = [s for s in (task.result() for task in tasks) if s is not None]
        # An item whose result never arrived (for example, filtered out by an If/Else) is dropped.
        results = [s.result for s in scopes if s.has_result]
        await self.emit(
            "node_succeeded",
            node_id=node.id,
            durationMs=round((time.monotonic() - started) * 1000),
            outputs={"results": preview(results)},
            items=len(items),
            results=len(results),
        )
        return Outcome("succeeded", {"results": results})

    async def _fail(
        self, node: RunNode, error: str, attempt: int, extra: dict[str, Any]
    ) -> Outcome:
        self.failed = True
        await self.emit("node_failed", node_id=node.id, error=error, attempt=attempt, **extra)
        return Outcome("failed", reason=error)

    def _add_usage(self, usage: Usage) -> None:
        self.usage.tokens_in += usage.tokens_in
        self.usage.tokens_out += usage.tokens_out
        self.usage.cost += usage.cost
        # Real totals can pass an estimate that stayed under the limit; then nothing more starts.
        if self.limit_error is None:
            self.limit_error = self.options.budget.exceeded(self.usage)


class _ScopeRun:
    """Runs one sub-graph: the top level, or one item of a Loop.

    Inside a Loop, the Loop node itself is not run: its inner "item" output is already known, and
    whatever reaches its inner "result" input is this item's result.
    """

    def __init__(self, engine: _Engine, scope: str | None, iteration: int | None, item: Any = None):
        self.engine = engine
        self.scope = scope
        self.iteration = iteration
        self.item = item
        self.nodes = {n.id: n for n in engine.flow.nodes.values() if n.scope == scope}
        members = set(self.nodes) | ({scope} if scope else set())
        # Children of a Loop are not members of the top level, so inner edges stay inside the Loop.
        self.edges = [e for e in engine.flow.edges if e.source in members and e.target in members]
        self.outgoing: dict[str, list[RunEdge]] = defaultdict(list)
        self.waiting: dict[str, int] = dict.fromkeys(self.nodes, 0)
        for e in self.edges:
            self.outgoing[e.source].append(e)
            if e.target != scope:
                self.waiting[e.target] += 1
        self.live: dict[tuple[str, str], list[tuple[int, Any]]] = defaultdict(list)
        self.dead: dict[tuple[str, str], list[str]] = defaultdict(list)
        self.outcomes: dict[str, Outcome] = {}
        self.inputs: dict[str, dict[str, Any]] = {}
        self.started: set[str] = set()
        self.tasks: dict[asyncio.Task[Outcome], RunNode] = {}
        self.result: Any = None
        self.has_result = False
        self.failed = False
        self.failure = ""

    @property
    def _extra(self) -> dict[str, Any]:
        return {} if self.iteration is None else {"iteration": self.iteration}

    async def run(self) -> None:
        try:
            if self.scope is not None:
                for e in self.outgoing[self.scope]:
                    await self._deliver(e, self.item)
            for node_id, count in list(self.waiting.items()):
                if count == 0:
                    await self._ready(self.nodes[node_id])
            while self.tasks:
                done, _ = await asyncio.wait(self.tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    node = self.tasks.pop(task)
                    await self._finish(node, task.result())
        except asyncio.CancelledError:
            await self._cancel()
            raise

    async def _cancel(self) -> None:
        running = list(self.tasks.values())
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()
        for node in [*running, *(n for n in self.nodes.values() if n.id not in self.outcomes)]:
            if node.id not in self.outcomes:
                self.outcomes[node.id] = Outcome("cancelled")
                await self.engine.emit("node_cancelled", node_id=node.id, **self._extra)

    def _skip_reason(self, node: RunNode) -> str | None:
        """A node is skipped when a required input got nothing, when it has connections and none
        of them delivered anything (it sits wholly on a dead branch), or when an input got nothing
        because the node feeding it failed. That last rule covers optional inputs too: an If/Else
        whose condition came from a failed node must not quietly take its False side."""
        ports = [p for p in node.inputs if not p.inner]
        live = {p.name for p in ports if self.live[(node.id, p.name)]}
        reasons = [r for p in ports for r in self.dead[(node.id, p.name)]]
        lost = any(
            p.name not in live and "upstream_failed" in self.dead[(node.id, p.name)] for p in ports
        )
        if lost:
            return "upstream_failed"
        starved = any(p.required and p.name not in live for p in ports)
        if not starved and (live or not reasons):
            return None
        return "upstream_failed" if "upstream_failed" in reasons else "branch_not_taken"

    async def _ready(self, node: RunNode) -> None:
        if node.id in self.started:
            return
        self.started.add(node.id)
        engine, top = self.engine, self.scope is None
        if top and node.id in engine.options.seed:
            # A re-run reuses this node's output from the earlier run.
            await engine.emit("node_cached", node_id=node.id, source="previous_run")
            await self._finish(
                node, Outcome("succeeded", dict(engine.options.seed[node.id]), "reused")
            )
            return
        if top and engine.options.rerun is not None and node.id not in engine.options.rerun:
            await engine.emit("node_skipped", node_id=node.id, reason="not_rerun")
            await self._finish(node, Outcome("skipped", reason="not_rerun"))
            return
        reason = "limit_reached" if self.engine.limit_error else self._skip_reason(node)
        if reason:
            await self.engine.emit("node_skipped", node_id=node.id, reason=reason, **self._extra)
            await self._finish(node, Outcome("skipped", reason=reason))
            return
        try:
            inputs = self._inputs(node)
        except NodeError as e:
            await self._finish(node, await self.engine._fail(node, str(e), 1, self._extra))
            return
        self.inputs[node.id] = inputs
        hit = await engine.cached(engine.cache_key_for(node, inputs))
        if hit is not None:
            await engine.emit("node_cached", node_id=node.id, source="cache", **self._extra)
            await self._finish(node, Outcome("succeeded", hit, "cached"))
            return
        await self.engine.emit("node_queued", node_id=node.id, **self._extra)
        run = self.engine.run_loop if node.container else self.engine.run_node
        self.tasks[asyncio.create_task(run(node, inputs, self.iteration))] = node

    def _inputs(self, node: RunNode) -> dict[str, Any]:
        inputs: dict[str, Any] = {}
        for p in node.inputs:
            if p.inner:
                continue
            values = [v for _, v in sorted(self.live[(node.id, p.name)], key=lambda x: x[0])]
            if not values:
                continue
            converted = [coerce(v, p.data_type, p.label) for v in values]
            inputs[p.name] = converted if p.multiple else converted[0]
        return inputs

    async def _finish(self, node: RunNode, outcome: Outcome) -> None:
        self.outcomes[node.id] = outcome
        await self.engine.record(node, self.inputs.get(node.id, {}), outcome, self.iteration)
        if outcome.status == "failed" and not self.failed:
            self.failed = True
            self.failure = f"{node.label}: {outcome.reason}"
        for e in self.outgoing[node.id]:
            if outcome.status == "succeeded" and e.source_port in outcome.outputs:
                await self._deliver(e, outcome.outputs[e.source_port])
            else:
                failed = outcome.status == "failed" or outcome.reason == "upstream_failed"
                await self._kill(e, "upstream_failed" if failed else "branch_not_taken")

    async def _deliver(self, edge: RunEdge, value: Any) -> None:
        await self.engine.emit(
            "edge_data",
            edge_id=edge.id,
            size=size_of(value),
            preview=preview(value),
            **self._extra,
        )
        if edge.target == self.scope:
            if not self.has_result:
                self.result, self.has_result = value, True
            return
        self.live[(edge.target, edge.target_port)].append((edge.index, value))
        await self._arrived(edge.target)

    async def _kill(self, edge: RunEdge, reason: str) -> None:
        if edge.target == self.scope:
            return
        self.dead[(edge.target, edge.target_port)].append(reason)
        await self._arrived(edge.target)

    async def _arrived(self, node_id: str) -> None:
        self.waiting[node_id] -= 1
        if self.waiting[node_id] == 0:
            await self._ready(self.nodes[node_id])


async def run_flow(
    flow: CompiledFlow, *, run_id: str, sink: EventSink, options: EngineOptions
) -> RunResult:
    """Runs a flow to the end. Cancelling the calling task cancels the run and every node in it."""
    engine = _Engine(flow, run_id, sink, options)
    started = time.monotonic()
    await engine.emit("run_started", nodeCount=len(flow.nodes))
    scope = _ScopeRun(engine, None, None)
    status: RunStatus = "succeeded"
    try:
        await scope.run()
        # A run cut short by its limit did not do all it was meant to, even if no node failed.
        status = "failed" if engine.failed or engine.limit_error else "succeeded"
    except asyncio.CancelledError:
        status = "cancelled"
        raise
    finally:
        await engine.emit(
            "run_finished",
            status=status,
            durationMs=round((time.monotonic() - started) * 1000),
            tokensIn=engine.usage.tokens_in,
            tokensOut=engine.usage.tokens_out,
            cost=round(engine.usage.cost, 6),
            **({"error": engine.limit_error} if engine.limit_error else {}),
        )
    return RunResult(status, scope.outcomes, engine.usage)
