"""Measures the execution engine on its own: no database, no HTTP.

Run from the repository root:  apps/api/.venv/Scripts/python benchmarks/engine_bench.py
(on macOS or Linux: apps/api/.venv/bin/python benchmarks/engine_bench.py)
"""

import asyncio
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from flowforge.engine.compile import compile_flow
from flowforge.engine.scheduler import EngineOptions, run_flow
from flowforge.providers.base import ProviderRegistry
from tests.engine.helpers import flow, node, registry


class Count:
    def __init__(self) -> None:
        self.n = 0

    async def __call__(self, event: object) -> None:
        self.n += 1


async def timed(doc, concurrency: int) -> tuple[float, int]:
    compiled = compile_flow(doc, registry())
    assert compiled.flow is not None, compiled.issues
    sink = Count()
    options = EngineOptions(
        registry=registry(), providers=ProviderRegistry(()), max_concurrency=concurrency
    )
    start = time.perf_counter()
    result = await run_flow(compiled.flow, run_id="bench", sink=sink, options=options)
    assert result.status == "succeeded", result.status
    return time.perf_counter() - start, sink.n


def branches(width: int, depth: int, delay: float):
    """`width` independent chains of `depth` nodes that each wait `delay` seconds, like API calls."""
    nodes, edges = [], []
    for b in range(width):
        for d in range(depth):
            nodes.append(node(f"n{b}_{d}", "probe", delay=delay))
            if d:
                edges.append(f"n{b}_{d - 1}.out > n{b}_{d}.in")
    return flow(nodes, edges)


def layered(layers: int, width: int):
    """Instant nodes in layers, each node fed by two nodes of the layer before: pure scheduling."""
    nodes, edges = [], []
    for layer in range(layers):
        for i in range(width):
            nodes.append(node(f"l{layer}_{i}", "probe", value="ok"))
            if layer:
                edges.append(f"l{layer - 1}_{i}.out > l{layer}_{i}.in")
                edges.append(f"l{layer - 1}_{(i + 1) % width}.out > l{layer}_{i}.in")
    return flow(nodes, edges)


async def main() -> None:
    print("## Parallel speedup: 8 chains x 3 nodes, each node waits 200 ms")
    doc = branches(8, 3, 0.2)
    serial, _ = await timed(doc, 1)
    parallel, _ = await timed(doc, 8)
    print(f"concurrency 1: {serial:.2f} s (ideal 4.80 s)")
    print(f"concurrency 8: {parallel:.2f} s (ideal 0.60 s)")
    print(f"speedup: {serial / parallel:.1f}x")

    print("\n## Scheduling overhead: instant nodes, 5 runs each, median")
    for layers, width in [(10, 10), (10, 25), (20, 25)]:
        doc = layered(layers, width)
        await timed(doc, 8)  # warm up
        times, events = [], 0
        for _ in range(5):
            t, events = await timed(doc, 8)
            times.append(t)
        t = statistics.median(times)
        n = layers * width
        print(
            f"{n} nodes, {2 * (layers - 1) * width} edges: {t * 1000:.0f} ms run, "
            f"{t / n * 1e6:.0f} us per node, {events / t:,.0f} events/s"
        )


asyncio.run(main())
