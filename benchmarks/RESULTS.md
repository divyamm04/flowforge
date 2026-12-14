# Benchmark results

Measured on 15 December 2026 on one laptop: Intel Core i5-12450H, 16 GB RAM, Windows 11. The browser
rendered on the integrated Intel UHD Graphics (the laptop's RTX 3050 was not used). Python 3.12,
Chromium from Playwright, production build of the web app. Run them yourself with the commands
below; numbers on other machines will differ.

## Parallel execution

`apps/api/.venv/Scripts/python benchmarks/engine_bench.py`

Eight independent chains of three nodes, each node waiting 200 ms (standing in for an API call):

| Concurrency limit | Time   | Ideal  |
| ----------------- | ------ | ------ |
| 1                 | 4.91 s | 4.80 s |
| 8                 | 0.61 s | 0.60 s |

**8.0x faster** with the default limit of 8, within 2% of ideal.

## Scheduling overhead

Same script. Nodes that finish instantly, in layers where each node has two parents, so the time
is all scheduling, events and value checks. Median of five runs:

| Nodes | Edges | Run time | Per node | Events per second |
| ----- | ----- | -------- | -------- | ----------------- |
| 100   | 180   | 4 ms     | 41 µs    | 118,000           |
| 250   | 450   | 10 ms    | 42 µs    | 115,000           |
| 500   | 950   | 20 ms    | 40 µs    | 122,000           |

Cost per node stays flat up to the 500-node limit on a flow.

## Event delivery to the browser

`apps/api/.venv/Scripts/python benchmarks/latency_bench.py 30`, with the API and one worker running.
The rate limit was raised for this test (`FLOWFORGE_RUNS_PER_MINUTE=1000`).

From the moment the engine emits an event in the worker, through the database, to its arrival on
the API's server-sent event stream. A 21-node flow, 30 runs, 2,550 events:

| Database    | p50    | p95    | Max    | Run start (POST to first event), p50 |
| ----------- | ------ | ------ | ------ | ------------------------------------ |
| SQLite      | 92 ms  | 144 ms | 158 ms | 315 ms                               |
| Postgres 17 | 100 ms | 163 ms | 170 ms | 251 ms                               |

The worker writes events in batches every 100 ms, and the API checks for new ones every 100 ms, so
this is the expected range. Run start includes the worker's 250 ms poll for queued runs. Postgres
`LISTEN/NOTIFY` would bring both down; see `docs/decisions.md`.

## Canvas frame rate during a run

`pnpm test:perf`. A grid of nodes plays a simulated run (Preview a run), with data particles on
every edge that carries a value, while the test counts frames for five seconds:

| Nodes | Average fps | Slowest frame | Particles at once |
| ----- | ----------- | ------------- | ----------------- |
| 100   | 60          | 33 ms         | 78                |
| 200   | 45          | 67 ms         | 137               |
| 300   | 27          | 133 ms        | 228               |

Before the animation work in Phase 3 (particles moved by CSS transforms over cached path points,
events applied once per frame, pooled particle elements) the 100-node run ran at 11 to 16 fps on
the same machine. The 200- and 300-node numbers are reported, not tuned for; the tests check only
that particles appear.
