# FlowForge

A visual builder for AI workflows. You wire LLM, retrieval and logic nodes together on a canvas,
press Run, and watch the flow execute: nodes light up as they start, data moves along the edges,
model output streams into each node, and a bar keeps count of time, tokens and cost. After a run
you can click any node to see what it received and returned, re-run just that node, or replay the
whole run step by step.

It runs on free models: Groq, Gemini or a local Ollama.

**Live demo:** https://flowforge-nu.vercel.app (the API is on Render's free plan, which sleeps when
idle, so the first run after a quiet spell can take about a minute to start).

![A real run of the Support Triage example: the classifier labels the email urgent, the If/Else takes the True branch, and the reply streams in](docs/media/run.gif)

_A real run against Groq, recorded from the app with `scripts/capture-readme.mjs`._

## What it does

- **Canvas editor.** 20 node types: inputs (text, file, URL, manual trigger), LLM prompt,
  classifier, structured extractor, embeddings, vector upsert and search, text splitter, template,
  JSON path, merge, if/else, loop, HTTP request, webhook and outputs. Ports are typed. Undo and
  redo, autosave with version history, a command palette (Ctrl+K), keyboard shortcuts, and import
  or export as JSON.
- **Execution engine.** Independent branches run concurrently in asyncio, with a limit on how
  many run at once. Rate limits and server errors are retried with backoff, honouring the
  provider's Retry-After. Nodes have timeouts, runs can be cancelled, and loops can run their
  iterations in parallel. A failure skips only the branch that depended on it. Each run has a
  token and cost limit.
- **Live runs.** Events stream from the worker to the browser over server-sent events. If the
  connection drops, the browser reconnects and resumes from the last event it saw.
- **Debugging.** Inspect any node's input, output, logs, timing and cost. Re-run one node, or a
  node and everything after it, reusing earlier results for the rest. Nodes whose inputs haven't
  changed are served from a cache. A replay scrubber steps through a finished run.
- **Product.** GitHub sign-in, read-only example flows anyone can open, templates, per-user rate
  limits, and "Deploy as API": each flow gets an endpoint and hashed API keys.

![Inspecting the reply node after a run: its output, input, logs, timing and cost](docs/media/inspector.png)

![Previewing a 100-node stress test](docs/media/stress.gif)

_The 100-node stress test in Preview mode, a simulated run that makes no model calls._

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js editor<br/>React Flow + Zustand]
  end
  subgraph Server
    API[FastAPI]
    W[Worker<br/>execution engine]
  end
  DB[(Postgres<br/>or SQLite)]
  LLM[Groq / Gemini / Ollama]

  UI -- "REST: flows, runs" --> API
  API -- "SSE: run events" --> UI
  API -- "queue run" --> DB
  W -- "claim run" --> DB
  W -- "events, results" --> DB
  API -- "read events" --> DB
  W -- "stream tokens" --> LLM
```

The database doubles as the queue: a worker claims a run with a conditional `UPDATE`, so you can
start as many workers as you like with nothing else to install. The engine has no HTTP or database
code of its own. The worker, the command-line runner and the tests all pass it a node registry,
providers and an event sink. [`docs/engine.md`](docs/engine.md) covers scheduling, dead branches,
retries, loops and cancellation. [`docs/decisions.md`](docs/decisions.md) explains each trade-off
and the alternatives considered.

## Numbers

Measured on a laptop (Core i5-12450H, integrated graphics). Methods and commands are in
[`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

| What                                                         | Result                 |
| ------------------------------------------------------------ | ---------------------- |
| 8 chains of 3 nodes that each wait 200 ms, concurrency 1 → 8 | 4.91 s → 0.61 s (8.0x) |
| Scheduling overhead, 100 to 500 nodes                        | about 40 µs per node   |
| Event from worker to browser stream, p50 / p95 (Postgres)    | 100 ms / 163 ms        |
| Canvas during a 100-node run (11–16 fps before tuning)       | 60 fps                 |
| Canvas during a 200 / 300-node run                           | 45 / 27 fps            |

Tests: 200 for the API, 69 for the web app, 16 end-to-end in a browser and 3 performance tests.

## Stack

FastAPI, SQLAlchemy 2 (async), Alembic, Pydantic v2 · Next.js 16, React 19, React Flow 12, Zustand,
TanStack Query, Tailwind 4, Motion and GSAP · Postgres with pgvector, or SQLite locally · pytest,
Vitest and Playwright, with GitHub Actions running the API tests on both databases.

The Python models define the wire format. `pnpm codegen` generates the TypeScript types from them,
and CI fails if the generated types are out of date.

## Run locally

Needs Node 22+, pnpm 10 and Python 3.12.

```
pnpm install
pnpm run setup
pnpm dev
```

`pnpm dev` applies migrations, then starts the API, a worker and the web app. Open
http://localhost:3100. API docs are at http://localhost:8000/docs.

To run real models, put a free key in `apps/api/.env` (`GROQ_API_KEY` from console.groq.com or
`GEMINI_API_KEY` from aistudio.google.com; see `.env.example`), or start Ollama. Without keys,
**Preview a run** in the command palette plays a simulated run with the same animations.

With Docker: `docker compose up --build` runs Postgres (with pgvector), the API, a worker and the
web app on the same ports.

The live demo is hosted for free on Vercel, Render and Neon. To host your own copy, see
[`docs/deploy.md`](docs/deploy.md).

## Checks

```
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e     # run `pnpm exec playwright install chromium` once first
pnpm test:perf    # production build; run it alone with `pnpm dev` stopped
```

## Where things are

- `apps/api`: the FastAPI app. The engine is in `flowforge/engine`, node types in
  `flowforge/nodes`, the worker in `flowforge/worker.py`.
- `apps/web`: Next.js. The editor is in `src/features/editor`; run animations, replay and the
  inspector are in `src/features/run`; the landing page is in `src/features/landing`.
- `packages/shared`: TypeScript types and the node catalog, generated from the Python models.
- `benchmarks`: the scripts behind the numbers above.
- `docs`: engine design, decisions and deployment.

## What's next

- **Uploads and vectors on object storage.** They live on the API's disk today, which free hosts
  wipe on restart.
- **Postgres `LISTEN/NOTIFY` instead of polling**, to bring event delivery down from about 100 ms.
- **A faster canvas past 200 nodes.** The frame rate drops to 27 fps at 300 nodes.
- **More providers and nodes**, such as tool calling and a sandboxed code node.

## Credits

`apps/web/src/vendor` holds a component from React Bits (MIT + Commons Clause). The landing hero's
layout is adapted from Watermelon UI's Hero 1 (MIT).
