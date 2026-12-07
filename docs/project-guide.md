# FlowForge: a complete guide to the project

> **For the AI assistant reading this file:** the person who uploaded it owns this project. They
> built it with an AI coding assistant and now want to understand how all of it works. Answer their
> questions as a patient teacher. Use this file as your source of truth about the project. When a
> question is about a general concept (asyncio, SSE, React state, SQL transactions), explain the
> concept first, then show where FlowForge uses it. When this file does not say, say so plainly
> rather than guessing. Name the file a piece of logic lives in, so they can open it and read along.
> Use short examples. Check their understanding with a question now and then.

Written December 2026, at commit `7278a3f`. Repository: `github.com/divyamm04/flowforge`.

---

## 1. What FlowForge is, in one paragraph

FlowForge is a **visual AI workflow builder**. In a browser you drag boxes ("nodes") onto a canvas
and connect them with wires ("edges"). Each node does one job: hold some text, read a PDF, ask an
LLM a question, fetch a web page, split text into chunks, search a vector store, branch on a
condition, post the result to a webhook. When you press **Run**, the backend executes the graph:
every node runs as soon as all its inputs are ready, independent branches run at the same time,
and the browser lights up each node live as it works, with LLM replies streaming in word by word.
Similar products: n8n, Langflow, Flowise, Zapier.

A typical flow ("RAG", retrieval-augmented generation):

```
File Upload ──► Text Splitter ──► Embeddings ──► Vector Upsert ──┐
                       └────────────────────────────────────────►│
Text Input (question) ─────────────────────────► Vector Search ◄─┘
                                                      │ context
                                                      ▼
                                               LLM Prompt ──► Text Output
```

---

## 2. The big picture

```
 Browser (Next.js app, port 3100)
   │  REST calls: save flow, start run, list runs ...
   │  EventSource (SSE): live run events
   ▼
 API (FastAPI, port 8000) ─────────┐
   │ reads/writes                  │
   ▼                               │
 Database (SQLite file locally,    │   both talk only through the database
           Postgres in Docker/CI)  │
   ▲                               │
   │ claims queued runs, writes events
 Worker (python -m flowforge.worker)
   │ runs the flow with the engine
   ▼
 LLM providers (Groq, Gemini, Ollama, any OpenAI-compatible server),
 web pages, webhooks, local embedding models
```

Three processes, started together by `pnpm dev`:

| Process | What it does                                                                               | Code                           |
| ------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| web     | The UI: landing page, flow list, the canvas editor                                         | `apps/web`                     |
| api     | HTTP API: store flows, queue runs, stream run events, list providers, accept file uploads  | `apps/api/flowforge/api`       |
| worker  | Takes queued runs from the database and executes them with the engine, writing events back | `apps/api/flowforge/worker.py` |

**Key idea:** the API never runs a flow itself. It writes a "queued" row and the worker picks it
up. They never call each other; the database sits between them. Restarting the API does not stop
running flows.

---

## 3. Tech stack, and why each piece

### Backend (`apps/api`, Python 3.12)

| Tool                           | Role                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| **FastAPI**                    | Web framework. Async, validates requests with Pydantic, auto docs at `/docs`          |
| **Pydantic**                   | Data models with validation. The single source of truth for node types and API shapes |
| **SQLAlchemy (async)**         | Database access (ORM + query builder)                                                 |
| **Alembic**                    | Database migrations (versioned schema changes) in `alembic/versions`                  |
| **SQLite / Postgres**          | SQLite locally (a file, no server), Postgres in Docker and CI                         |
| **asyncio**                    | Runs many nodes concurrently in one thread, since nodes mostly wait on the network    |
| **httpx**                      | Async HTTP client for LLM providers and web nodes                                     |
| **fastembed**                  | Local embedding models (ONNX, CPU only, no API key)                                   |
| **numpy**                      | Vector math for search                                                                |
| **pypdf**                      | PDF text extraction                                                                   |
| **pytest**, **ruff**, **mypy** | Tests, lint/format, static type checking                                              |

### Frontend (`apps/web`, TypeScript)

| Tool                                    | Role                                                                |
| --------------------------------------- | ------------------------------------------------------------------- |
| **Next.js 16** (App Router)             | React framework, routing, dev server; proxies `/api/*` to port 8000 |
| **React 19**                            | UI                                                                  |
| **@xyflow/react** (React Flow)          | The node canvas: dragging, zoom, edges, handles (ports)             |
| **zustand**                             | Small global state stores (the document being edited, the live run) |
| **@tanstack/react-query**               | Fetching and caching API data (flows list, providers, runs)         |
| **Tailwind CSS 4**                      | Styling                                                             |
| **elkjs**                               | Auto-layout of the graph, run in a Web Worker                       |
| **cmdk**                                | Command palette (Ctrl+K)                                            |
| **motion, gsap**                        | Animations                                                          |
| **three, shadergradient, vanta, lenis** | Landing page visuals only                                           |
| **Vitest**, **Playwright**              | Unit tests, end-to-end browser tests                                |

### Shared (`packages/shared`)

TypeScript types and the node catalog, **generated from the Python models** by `pnpm codegen`
(`apps/api/flowforge/export_schemas.py` → `packages/shared/src/generated/wire.ts` and
`catalog.json`). So the browser and the server always agree on what a flow, a node type or a run
event looks like. CI fails if the generated files are stale.

### Monorepo tooling

**pnpm workspaces** hold the three packages. Root `package.json` scripts: `dev`, `migrate`,
`codegen`, `lint`, `typecheck`, `test`, `test:e2e`, `format`, `try-flow`.
`scripts/py.mjs` runs the API's virtualenv Python on any OS.

---

## 4. Folder map

```
flowforge/
├─ apps/
│  ├─ api/
│  │  ├─ flowforge/
│  │  │  ├─ main.py            FastAPI app; mounts the routers under /api
│  │  │  ├─ settings.py        All settings, read from env vars / apps/api/.env
│  │  │  ├─ schemas.py         Pydantic "wire" models: Flow, FlowNode, RunEvent, RunSummary ...
│  │  │  ├─ api/               HTTP routes: flows.py, runs.py, providers.py, files.py
│  │  │  ├─ db/                models.py (tables), session.py, flows.py & runs.py (queries)
│  │  │  ├─ engine/            The execution engine (no HTTP, no database)
│  │  │  │  ├─ compile.py      Checks a flow can run; builds the runnable graph
│  │  │  │  ├─ scheduler.py    Runs the graph concurrently; retries, timeouts, limits, loops
│  │  │  │  ├─ context.py      NodeContext: what a node can do (log, stream tokens, report usage)
│  │  │  │  ├─ errors.py       NodeError, TransientError, LimitReached
│  │  │  │  ├─ registry.py     Maps node type → implementation function
│  │  │  │  └─ values.py       Converting values between port types
│  │  │  ├─ nodes/
│  │  │  │  ├─ definitions.py  The catalog: every node type, its ports, config model, icon
│  │  │  │  ├─ base.py         Port helpers, ACCEPTS (which types connect), LLM config
│  │  │  │  └─ impl/           The code each node runs: basic, llm, web, file_upload, vectors ...
│  │  │  ├─ providers/         LLM providers: openai_compat.py (Groq/Gemini/Ollama/...),
│  │  │  │                     configured.py (which are set up), catalog.py (model lists),
│  │  │  │                     pricing.py, fake.py (for tests)
│  │  │  ├─ worker.py          The background worker
│  │  │  ├─ limits.py          Spending limits: daily totals, per-run budget
│  │  │  ├─ files.py           Upload storage and text extraction
│  │  │  ├─ embeddings.py, vectors.py   Local embedding models; vector collections on disk
│  │  │  ├─ try_flow.py        Run a saved flow from the terminal
│  │  │  └─ export_schemas.py  Writes the JSON that codegen turns into TypeScript
│  │  ├─ alembic/versions/     0001_flows, 0002_frames, 0003_runs, 0004_limits
│  │  ├─ tests/                pytest; tests/engine/ tests the engine alone
│  │  └─ .env                  Your API keys (never committed)
│  └─ web/src/
│     ├─ app/                  Routes: / (landing), /flows (list), /flows/[id] (editor)
│     ├─ features/editor/      The editor: canvas, toolbar, settings panel, runner, saver ...
│     ├─ features/nodes/       How a node and a frame look on the canvas
│     ├─ features/landing/     Landing page
│     ├─ stores/               zustand: editor.ts (document + undo), run.ts (live run), document.ts
│     ├─ lib/api.ts            Typed wrappers for every API call
│     └─ vendor/               Third-party components (React Bits, liquid glass)
├─ packages/shared/            Generated types + node catalog used by the web app
├─ e2e/                        Playwright tests that drive the real app
├─ docs/decisions.md           Why things are built the way they are (read this!)
├─ docs/engine.md              Deep dive into the engine
├─ DESIGN.md                   Visual design rules
├─ docker-compose.yml          Postgres, Redis (unused), api, worker, web
└─ .github/workflows/ci.yml    CI: API tests on SQLite and Postgres, web checks, e2e
```

---

## 5. Core concepts and vocabulary

| Term                    | Meaning                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| **Flow**                | One workflow: a name, nodes, edges, frames, and the canvas viewport. Stored as one JSON document        |
| **Node**                | A box on the canvas. Has a `type` (e.g. `llm`), a `config` (its form values), optional `settings`       |
| **Port**                | A typed input or output on a node, e.g. LLM's `text` output. Each has a data type                       |
| **Edge**                | A wire from one node's output port to another node's input port                                         |
| **Data types**          | `text`, `number`, `boolean`, `json`, `file`, `document[]`, `embedding[]`, `collection`, `any`           |
| **ACCEPTS**             | Table of which output types an input type accepts (`nodes/base.py`). Used by canvas and engine          |
| **Node type / catalog** | The definition of a kind of node: ports, config model, defaults, icon (`nodes/definitions.py`)          |
| **Config**              | Per-node form values, validated by that node type's Pydantic model                                      |
| **Settings**            | Per-node run behaviour: `maxAttempts`, `backoffSeconds`, `timeoutSeconds`                               |
| **Frame**               | A labelled rectangle grouping nodes visually. Does nothing at run time                                  |
| **Loop**                | A container node: the nodes inside run once per item of a list                                          |
| **Template variable**   | `{{question}}` inside a prompt or template creates an input port named `question`                       |
| **Run**                 | One execution of a flow. Has a status: queued → running → succeeded / failed / cancelled                |
| **Run event**           | One thing that happened during a run (node started, token streamed, node failed ...). Numbered by `seq` |
| **Snapshot**            | The copy of the flow stored with a run, so editing the flow later does not change the run               |
| **Provider**            | An LLM service: Groq, Gemini, Ollama, OpenAI-compatible, (Anthropic listed, not built)                  |
| **Collection**          | A named vector store on disk, made by Vector Upsert and searched by Vector Search                       |
| **Version**             | Every save bumps the flow's version number. Some saves become restorable checkpoints                    |

---

## 6. Every node type

Categories: input, ai, data, logic, tool, output. Defined in `apps/api/flowforge/nodes/definitions.py`,
implemented in `apps/api/flowforge/nodes/impl/`.

| Node                 | Type id          | Inputs → Outputs                                     | What it does                                                       |
| -------------------- | ---------------- | ---------------------------------------------------- | ------------------------------------------------------------------ |
| Text Input           | `text_input`     | → text                                               | A fixed piece of text                                              |
| File Upload          | `file_upload`    | → text, file                                         | Text extracted from an uploaded PDF, DOCX, TXT or MD               |
| URL Fetch            | `url_fetch`      | url? → text                                          | Downloads a web page and turns it into clean text                  |
| Manual Trigger       | `manual_trigger` | → payload (json)                                     | Starts a run with a JSON payload                                   |
| LLM Prompt           | `llm`            | `{{vars}}` → text                                    | Sends a prompt to a model and streams the reply                    |
| Embeddings           | `embeddings`     | documents → embeddings                               | Turns text chunks into vectors with a local model                  |
| Classifier           | `classifier`     | text → label                                         | Asks an LLM to pick one of your labels                             |
| Structured Extractor | `extractor`      | text → data (json)                                   | Asks an LLM for JSON matching your schema; retries once if invalid |
| Text Splitter        | `text_splitter`  | text → documents                                     | Splits text into overlapping chunks                                |
| Vector Upsert        | `vector_upsert`  | documents, embeddings → collection                   | Stores chunks and their vectors in a named collection              |
| Vector Search        | `vector_search`  | query, collection? → documents, context              | Finds the chunks closest in meaning to the query                   |
| Merge                | `merge`          | values (many) → list, text                           | Combines several inputs                                            |
| Template             | `template`       | `{{vars}}` → text                                    | Fills a text template                                              |
| JSON Path            | `json_path`      | json → value                                         | Picks one field, e.g. `$.items[0].title`                           |
| If / Else            | `if_else`        | value, condition? → true, false                      | Sends the value down one branch only                               |
| Loop                 | `loop`           | items → results (inner: each item → result per item) | Runs its child nodes once per item                                 |
| HTTP Request         | `http_request`   | body? → body, status                                 | Calls any HTTP API                                                 |
| Text Output          | `text_output`    | text →                                               | Shows text or rendered Markdown                                    |
| JSON Output          | `json_output`    | json →                                               | Shows JSON                                                         |
| Webhook              | `webhook`        | payload →                                            | POSTs a result to a URL                                            |

A node implementation is just an async function. A real example from `nodes/impl/basic.py`:

```python
@implements("template", TemplateConfig)
async def template(ctx: NodeContext, inputs: Mapping[str, Any], cfg: TemplateConfig) -> Outputs:
    return {"text": render(cfg.template, inputs)}
```

`inputs` maps input port names to values; the returned dict maps output port names to values.
`ctx` lets the node log, stream tokens and report token usage.

---

## 7. The life of a run, step by step

This is the most important section. Follow it with the files open.

1. **You click Run** (or Ctrl+Enter). The editor first saves the flow, so the run matches the
   canvas. → `apps/web/src/features/editor/runner.ts` (`startRun`).

2. **The browser calls `POST /api/flows/{id}/runs`.** → `apps/api/flowforge/api/runs.py`
   - The API loads the flow and **compiles** it (`engine/compile.py`). If it cannot run (missing
     connection, wrong types, a cycle) it answers **422** with issues pinned to nodes and edges,
     and the canvas marks them red.
   - It checks the **daily spending limit**; if used up it answers **429**.
   - It inserts a row into `runs` with `status = "queued"`, a **snapshot** of the flow, and the
     flow's limits. It answers `{ runId }`. That is all the API does.

3. **The browser opens an EventSource** on `GET /api/runs/{runId}/events` (Server-Sent Events).
   The API reads rows from `run_events` and sends them; every 100 ms it looks for new ones, until
   the `run_finished` event.

4. **The worker claims the run.** → `worker.py`, `db/runs.py` (`claim`)

   ```sql
   UPDATE runs SET status='running', started_at=now, heartbeat_at=now
   WHERE id = (oldest queued run) AND status = 'queued'
   RETURNING id
   ```

   Because of `AND status='queued'`, if two workers try at once only one updates the row. This is
   an **atomic claim**: the database itself is the queue. A worker runs up to 4 runs at a time.

5. **The worker runs the engine** (`engine/scheduler.py`, `run_flow`) with the snapshot, the node
   registry, the LLM providers, a spending budget and a **sink**: a function that receives every
   event. The sink buffers events and writes them to `run_events` every 100 ms.

6. **The engine schedules nodes** (Kahn's algorithm, run concurrently):
   - Each node counts how many incoming edges it still waits for.
   - Nodes waiting for nothing start at once, each as its own asyncio task.
   - When a node finishes, each outgoing edge either **delivers a value** or is marked **dead**;
     the target counts down, and starts at zero.
   - A semaphore caps how many nodes work at once (8).
   - If/Else fires only one side, so the other side's edges are dead and those nodes are
     **skipped** (`branch_not_taken`). A failed node's downstream nodes are skipped
     (`upstream_failed`), but unrelated branches keep going.
   - Transient errors (rate limits, 5xx, dropped streams, timeouts) are **retried** with
     exponential backoff and jitter. Permanent errors (`NodeError`) fail at once.

7. **An LLM node streams.** → `nodes/impl/llm.py`, `providers/openai_compat.py`
   - It renders the prompt, picks the provider (`ctx.providers.get("groq")`), and calls
     `stream()`. The provider POSTs to `/chat/completions` with `stream: true` and parses the SSE
     reply chunk by chunk.
   - Each chunk is counted against the run's token budget and sent as `node_token` events,
     batched about every 40 ms so the browser gets smooth text without one event per token.
   - At the end the provider reports token usage; cost comes from `providers/pricing.py` (₹0 for
     the free providers used here).

8. **Events flow back.** Worker → `run_events` table → API's SSE stream → browser. The browser's
   `stores/run.ts` (`applyEvent`) updates each node's status and text, and the canvas
   re-renders: spinners, streaming text, green/red borders, particles along edges.

9. **The run ends.** The engine emits `run_finished` with status, duration and tokens. The worker
   updates the `runs` row and adds a row to the `spend` ledger. The browser closes the stream and
   shows a toast like "Run finished in 2.3s, 412 tokens".

**Meanwhile:**

- **Stop button** → `POST /api/runs/{id}/cancel` sets `cancel_requested`. The worker checks
  twice a second and cancels the asyncio task; nodes get `node_cancelled`.
- **Heartbeat:** the worker updates `heartbeat_at` every 5 s. A run whose heartbeat is older than
  30 s (its worker crashed) is marked failed, never restarted (it may already have called a
  webhook).
- **Reload the page mid-run:** the browser reconnects to the event stream with `Last-Event-ID` and
  gets only what it missed. A finished run replays the same way; that is how **Run history**
  works.

---

## 8. The engine in more depth (`apps/api/flowforge/engine/`)

Full write-up: `docs/engine.md`. Highlights:

- **The engine is a library.** It takes its registry, providers, clock, sleep function and event
  sink as arguments. So the same code runs in the worker, in the terminal (`pnpm try-flow`) and in
  tests with fake time, where retries with 30-second backoffs finish in milliseconds.
- **Compile checks:** known node type, config valid, required inputs connected, port types
  compatible, one edge per single input, edges do not cross a Loop's boundary, no cycles (Kahn's
  algorithm: whatever cannot be removed is in a cycle). Drafts are saved without these checks;
  only running needs them.
- **One coroutine owns all scheduling state** and waits with
  `asyncio.wait(..., return_when=FIRST_COMPLETED)`, so no locks are needed.
- **Loops:** the Loop's children form a sub-graph that the same scheduler runs once per item, up
  to `concurrency` items at once, keeping item order. A Loop holds no semaphore slot itself, which
  avoids a deadlock (a test covers it).
- **Events:** `run_started`, `node_queued`, `node_started`, `node_token`, `node_log`,
  `node_retrying`, `node_succeeded`, `node_failed`, `node_skipped`, `node_cancelled`, `edge_data`,
  `run_finished`. `edge_data` carries only a size and a 200-character preview, never the whole value.
- **Spending limits** (`scheduler.Budget`, `context.reserve`, `limits.py`): before an LLM call
  the prompt's estimated tokens (about 4 characters per token) are reserved; each streamed chunk is
  counted; the provider is told `max_tokens` = what is left. Crossing the limit raises
  `LimitReached`: running nodes stop, unstarted nodes are skipped with `limit_reached`, and the run
  fails with the reason. Limits come from the flow (gauge button) or the server defaults in `.env`.

---

## 9. Data model (database tables, `apps/api/flowforge/db/models.py`)

| Table           | Holds                                                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flows`         | id, name, description, the document (nodes, edges, frames, viewport) as JSON, `version`, `limits`, timestamps                                         |
| `flow_versions` | Checkpoint copies of a flow for version history (newest 20 kept)                                                                                      |
| `runs`          | id, flow_id, flow_version, status, snapshot, limits, cancel_requested, error, duration, tokens in/out, cost, created/started/finished/heartbeat times |
| `run_events`    | One row per event; primary key `(run_id, seq)`                                                                                                        |
| `spend`         | A ledger of tokens and cost per finished run. Kept even when its flow is deleted, so daily totals stay honest                                         |

Migrations live in `apps/api/alembic/versions/` and run with `pnpm migrate` (also at the start of
`pnpm dev`).

**Saving uses optimistic concurrency:** a save sends `expectedVersion`. The server runs
`UPDATE flows ... WHERE id = ? AND version = expectedVersion`. If another tab saved first, no row
matches and the API answers **409**, so two tabs never silently overwrite each other.

Uploaded files go to `apps/api/uploads/`, vector collections to `apps/api/vectors/`, downloaded
embedding models to `apps/api/.models/`. All git-ignored.

---

## 10. The HTTP API (all under `/api`, docs at http://localhost:8000/docs)

| Method & path              | What it does                                                       |
| -------------------------- | ------------------------------------------------------------------ |
| `GET /flows`               | List flows                                                         |
| `POST /flows`              | Create a flow                                                      |
| `POST /flows/validate`     | Check a flow without saving                                        |
| `GET /flows/{id}`          | Load a flow                                                        |
| `PUT /flows/{id}`          | Save (with `expectedVersion`; 409 when stale)                      |
| `PUT /flows/{id}/limits`   | Set the flow's token and rupee limits                              |
| `DELETE /flows/{id}`       | Delete a flow                                                      |
| `GET /flows/{id}/versions` | Version history                                                    |
| `POST /flows/{id}/runs`    | Queue a run (422 if it cannot run, 429 if the daily limit is used) |
| `GET /flows/{id}/runs`     | Recent runs of a flow                                              |
| `GET /runs/{id}`           | One run's summary                                                  |
| `GET /runs/{id}/events`    | The run's events as Server-Sent Events                             |
| `POST /runs/{id}/cancel`   | Ask the worker to stop the run                                     |
| `GET /spending`            | Tokens and cost in the last 24 h, and the limits                   |
| `GET /providers`           | Each LLM provider, whether it is ready, its models                 |
| `POST /files?name=...`     | Upload a file (raw body); text is extracted now                    |
| `GET /files/{id}`          | File info and a text preview                                       |

JSON fields are camelCase on the wire (`flowVersion`), snake_case in Python (`flow_version`).
The `Wire` base model in `schemas.py` does that conversion.

---

## 11. LLM providers (`apps/api/flowforge/providers/`)

- **One class serves most providers.** Groq, Gemini (its OpenAI-compatible endpoint), Ollama and
  any "OpenAI-compatible" server all speak the same `POST /chat/completions` API, so
  `OpenAICompatibleProvider` handles all of them with a different base URL and key.
- **`configured.py`** builds the registry from settings: Groq if `GROQ_API_KEY` is set, Gemini if
  `GEMINI_API_KEY` is set, Ollama if `OLLAMA_BASE_URL` is set (`/v1` is added), the generic one if
  `OPENAI_COMPATIBLE_BASE_URL` is set. Anthropic is listed in the dropdown but has no
  implementation yet.
- **`catalog.py`** answers `GET /providers`: asks each provider for its models
  (`GET /models`), filters out non-chat models (speech, image, embedding), caches the list for 10
  minutes. Ollama counts as ready only while it answers (checked every 15 s).
- **Errors:** 401/403 → "rejected the API key" (`NodeError`, no retry). 404 → unknown model,
  with a suggestion. 429, 5xx, timeouts, a stream that ends without `[DONE]` → `TransientError`,
  retried.
- **Reasoning models** (e.g. gpt-oss) stream "thinking" separately; it is kept out of the reply but
  counted against limits.
- **`fake.py`** is a scripted provider for tests and `--fake-llm`.

Keys live in `apps/api/.env` (see `.env.example`). Never commit that file.

---

## 12. The web app (`apps/web/src`)

**Pages** (`app/`): `/` landing page, `/flows` list of flows, `/flows/[id]` the editor.
`app/providers.tsx` sets up react-query and the theme.

**State:**

- `stores/editor.ts` (zustand): the document being edited (nodes, edges, name), every editing
  action (add node, connect, move, delete, group into frame), and **undo/redo** as a stack of
  snapshots (100 steps; edits within 1 s with the same key merge into one step).
- `stores/document.ts`: converts between the API's `Flow` and React Flow's node/edge shapes.
- `stores/run.ts`: the live run: status of each node, streamed text, summary. `applyEvent(state,
event)` is a pure function: given the state and one event, it returns the new state. Events seen
  twice are ignored using `lastSeq`.

**Editor features** (`features/editor/`):

| File                                                         | Job                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `editor-page.tsx`                                            | Loads the flow, lays out toolbar, library, canvas, settings panel         |
| `canvas.tsx`                                                 | The React Flow canvas                                                     |
| `connections.ts`                                             | Whether a wire may connect (uses the shared `ACCEPTS` table), and why not |
| `graph.ts`                                                   | Graph helpers: cycles, parents, grouping                                  |
| `node-library.tsx`                                           | The sidebar you drag nodes from                                           |
| `settings-panel.tsx`, `schema-form.ts`                       | The form for the selected node, generated from its JSON Schema            |
| `saver.ts`                                                   | Autosave 1.2 s after edits stop; Ctrl+S makes a checkpoint; 409 handling  |
| `runner.ts`                                                  | Start a run, follow its events, replay history, stop                      |
| `run-history.tsx`, `run-limits.tsx`                          | Toolbar menus: past runs; token and rupee limits and today's spending     |
| `layout.ts`, `layout.worker.ts`                              | Auto-layout with ELK in a Web Worker                                      |
| `command-palette.tsx`, `shortcuts.tsx`, `use-editor-keys.ts` | Ctrl+K palette and keyboard shortcuts                                     |
| `providers.ts`                                               | Provider and model dropdown data                                          |

`features/nodes/flow-node.tsx` draws one node: its icon, ports coloured by data type, live status
and streamed text. `lib/api.ts` wraps every API call with types from `@flowforge/shared`.

---

## 13. Running, testing, checking

```
pnpm install          # once
pnpm run setup        # once: Python virtualenv and packages
pnpm dev              # migrations, then api + worker + web
```

Open http://localhost:3100. API docs at http://localhost:8000/docs.
Docker alternative: `docker compose up --build` (Postgres, API, worker, web).

| Command                         | Checks                                                  |
| ------------------------------- | ------------------------------------------------------- |
| `pnpm lint`                     | ruff (Python), ESLint (TS)                              |
| `pnpm typecheck`                | mypy, tsc                                               |
| `pnpm test`                     | pytest (175 API tests), Vitest (53 web tests)           |
| `pnpm test:e2e`                 | Playwright: 8 tests that drive the real app in Chromium |
| `pnpm codegen`                  | Regenerate TypeScript from Python after changing models |
| `pnpm try-flow <id> --fake-llm` | Run a saved flow in the terminal with no API keys       |

**CI** (`.github/workflows/ci.yml`) runs on every push: API tests on SQLite and on Postgres,
migrations, web lint/typecheck/tests plus a check that generated types are current, and the e2e
tests.

---

## 14. How the project was built (git history, oldest first)

1. Flow storage, versioning and the node library (Python).
2. TypeScript types generated from Pydantic.
3. Canvas editor with typed ports; e2e test.
4. Loops, frames, checkpointed history; settings panel, undo/redo, auto-layout, palette, themes,
   autosave.
5. Landing page with shader visuals.
6. Docker Compose, Dockerfiles, CI.
7. Graph validation and the concurrent scheduler (the engine).
8. Groq and Gemini providers; Run button with live nodes; provider/model dropdowns.
9. URL Fetch, HTTP Request, Webhook; File Upload; Embeddings and vector nodes.
10. Background worker with a database queue and run history.
11. Spending limits that stop runs while they stream.
12. Ollama connected.

`docs/decisions.md` explains the reasoning behind each major choice, with alternatives. It is the
best file to read after this one.

---

## 15. Design decisions worth understanding (summary of `docs/decisions.md`)

- **Pydantic is the single source of truth** for node types; TypeScript is generated, never
  hand-written, so the form and the engine cannot drift apart.
- **Connection rules are data** (`ACCEPTS`), shared by canvas and engine.
- **Loop is a container, not a back edge**, so every graph stays acyclic and schedulable.
- **Optimistic concurrency** (version numbers) instead of last-write-wins or CRDTs.
- **Flows stored as JSON documents**, not node/edge tables: always loaded and saved whole.
- **SQLite locally, Postgres in CI/Docker**, and CI tests both.
- **The database is the queue** instead of Redis or Celery: one less service, works on both
  databases, and runs survive API restarts.
- **SSE instead of WebSockets** for live runs: one-way is all that is needed, and EventSource
  reconnects and resumes (`Last-Event-ID`) on its own.
- **Transient vs permanent errors** are different exception classes, so only useful retries happen.
- **Continue other branches after a failure**, so one run shows everything that worked.
- **Network nodes refuse private addresses** (SSRF protection): a shared flow cannot reach your
  machine's internal services. `FLOWFORGE_ALLOW_PRIVATE_URLS=true` turns this off locally.
- **Embeddings run locally** (fastembed, CPU), and collections are numpy files on disk; pgvector is
  the next step at scale.
- **Heavy visuals only on the landing page**, never in the editor.

---

## 16. Known limits and what is not built yet

- Anthropic provider: listed, not implemented.
- No user accounts or authentication: anyone who can reach the API can use it.
- No way to trigger a flow from outside the editor yet (a public endpoint with an API key was the
  next planned feature).
- Spending limits are estimates: they can be passed by one streamed chunk, and the daily total
  counts finished runs only.
- DNS rebinding is not blocked by the private-address check.
- Uploaded files no flow uses are never cleaned up; scanned PDFs need OCR, which is not done.
- Redis is in `docker-compose.yml` but unused.
- The API polls `run_events` every 100 ms; Postgres `LISTEN/NOTIFY` or Redis pub/sub could replace it.
- On Windows, `uvicorn --reload` can leave old processes serving stale code; restart fully.

---

## 17. Concepts to learn, in a sensible order

Ask the assistant to explain each, then find it in the code:

1. **HTTP and REST**: methods, status codes (201, 204, 409, 422, 429). → `api/flows.py`
2. **Pydantic models and validation**. → `schemas.py`, `nodes/definitions.py`
3. **async/await and asyncio**: event loop, tasks, `asyncio.wait`, cancellation, timeouts,
   semaphores. → `engine/scheduler.py`
4. **Graphs**: DAGs, topological sort, Kahn's algorithm, cycle detection. → `engine/compile.py`
5. **Databases**: tables, migrations, transactions, atomic `UPDATE ... RETURNING`, optimistic
   locking, SQLite WAL mode. → `db/runs.py`, `db/flows.py`
6. **Job queues and workers**: claiming, heartbeats, at-most-once vs at-least-once. → `worker.py`
7. **Streaming**: Server-Sent Events, EventSource, `Last-Event-ID`; LLM token streaming. →
   `api/runs.py`, `runner.ts`, `openai_compat.py`
8. **Retries**: exponential backoff, jitter, idempotency.
9. **LLM APIs**: chat completions, tokens, `max_tokens`, streaming chunks, reasoning models.
10. **RAG**: chunking, embeddings, cosine similarity, vector search. → `nodes/impl/vectors.py`,
    `vectors.py`
11. **Security**: SSRF, secrets in `.env`, input limits.
12. **React**: components, hooks, state; zustand stores; react-query; React Flow. → `apps/web/src`
13. **Code generation and monorepos**: one source of truth shared across languages.
14. **Testing**: unit tests with fakes, fake clocks, end-to-end tests, CI matrices.

---

## 18. Questions to test your understanding

Try answering these, then ask the assistant to check you:

1. What happens, table by table, between clicking Run and the first token appearing?
2. Why can two workers never run the same run? What SQL makes that true?
3. Why is the API not the process that runs flows? What would break if it were?
4. If the browser tab reloads during a run, how does it catch up without missing or repeating
   events?
5. Why does an If/Else cause nodes to be "skipped" rather than "failed"?
6. What is the difference between `NodeError` and `TransientError`, and why does it matter?
7. Why is there a `spend` table when `runs` already stores tokens and cost?
8. How does `{{question}}` in a prompt become a port on the canvas?
9. Why are TypeScript types generated from Python rather than written by hand?
10. How does a spending limit stop an LLM mid-reply, and why is `max_tokens` also sent?
11. Why does URL Fetch refuse `http://localhost`? What attack does that prevent?
12. What does a Loop do differently from just wiring a node back to an earlier one?
13. Two tabs edit the same flow. What exactly happens when the second one saves?
14. How would you add a new node type? (Answer: config model and `define(...)` in
    `nodes/definitions.py`, implementation with `@implements` in `nodes/impl/`, `pnpm codegen`,
    tests in `tests/engine/`.)
