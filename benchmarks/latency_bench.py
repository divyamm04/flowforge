"""Measures how long a run event takes to reach a browser: from the moment the engine emits it in
the worker, through the database, to the API's server-sent event stream.

Needs the API and a worker running (`pnpm dev`, or `pnpm dev:api` and `pnpm dev:worker`). Run from
the repository root:  apps/api/.venv/Scripts/python benchmarks/latency_bench.py [runs]
"""

import json
import statistics
import sys
import time

import httpx

API = "http://127.0.0.1:8000/api"
RUNS = int(sys.argv[1]) if len(sys.argv) > 1 else 20


def chain(length: int) -> dict:
    nodes = [
        {
            "id": "in",
            "type": "text_input",
            "position": {"x": 0, "y": 0},
            "config": {"text": "hi"},
        }
    ]
    edges = []
    for i in range(length):
        nodes.append(
            {
                "id": f"t{i}",
                "type": "template",
                "position": {"x": 200 * (i + 1), "y": 0},
                "config": {"template": "{{text}}!"},
            }
        )
        source = "in" if i == 0 else f"t{i - 1}"
        edges.append(
            {
                "id": f"e{i}",
                "source": source,
                "sourcePort": "text",
                "target": f"t{i}",
                "targetPort": "text",
            }
        )
    return {"name": "latency benchmark", "nodes": nodes, "edges": edges}


def percentile(values: list[float], p: float) -> float:
    values = sorted(values)
    return values[min(len(values) - 1, round(p / 100 * (len(values) - 1)))]


with httpx.Client(timeout=30) as client:
    flow = client.post(f"{API}/flows", json=chain(20)).raise_for_status().json()
    delays: list[float] = []
    starts: list[float] = []
    try:
        for _ in range(RUNS):
            clicked = time.time()
            run = (
                client.post(f"{API}/flows/{flow['id']}/runs").raise_for_status().json()
            )
            first = None
            with client.stream("GET", f"{API}/runs/{run['runId']}/events") as stream:
                for line in stream.iter_lines():
                    if not line.startswith("data:"):
                        continue
                    received = time.time()
                    event = json.loads(line[5:])
                    delays.append((received - event["ts"]) * 1000)
                    first = first or received
                    if event["type"] == "run_finished":
                        break
            starts.append((first - clicked) * 1000)
    finally:
        client.delete(f"{API}/flows/{flow['id']}")

print(f"{RUNS} runs, {len(delays)} events")
print(
    f"event delivery: p50 {percentile(delays, 50):.0f} ms, p95 {percentile(delays, 95):.0f} ms, "
    f"max {max(delays):.0f} ms"
)
print(
    f"run start (POST to first event): p50 {statistics.median(starts):.0f} ms, "
    f"p95 {percentile(starts, 95):.0f} ms"
)
