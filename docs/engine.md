# The execution engine

Code: `apps/api/flowforge/engine/`. Tests: `apps/api/tests/engine/`.

The engine takes a saved flow, checks that it can run, and runs it as a graph of asyncio tasks.
While it runs it emits a stream of events that the browser animates and the database stores. It
has no HTTP or database code. The caller passes in the node registry, the LLM providers and
an event sink, so the same engine runs in the worker, in a CLI (`pnpm try-flow <id>`) and in
tests with fake time.

## 1. Compile: check before running (`compile.py`)

`compile_flow(doc, registry)` either returns a runnable graph or a list of issues, each pinned to a
node or an edge so the canvas can mark it:

| Check                                    | Example message                                 |
| ---------------------------------------- | ----------------------------------------------- |
| Known, implemented node type             | "HTTP Request cannot run yet"                   |
| Config matches the node's Pydantic model | "Chunk overlap must be smaller than chunk size" |
| Every required input connected           | "Question needs a connection"                   |
| Port types compatible                    | "Documents needs document[], not text"          |
| One edge into a single input             | "Text takes one connection"                     |
| Edges stay inside their Loop             | "Connections cannot cross a Loop boundary"      |
| No cycles                                | "This node is part of a loop of connections"    |

Cycles are found with Kahn's algorithm: repeatedly remove nodes with no incoming edges, and
whatever is left was in a cycle. That is O(V + E). A Loop's inner edges (item → child → result) are
left out of this check, because each item starts and ends an iteration rather than feeding back.

The editor saves drafts without these checks. A half-built flow must still be saveable; it just
cannot run.

## 2. Schedule: concurrent topological order (`scheduler.py`)

This is Kahn's algorithm again, run concurrently:

1. Every node counts the incoming edges it is still waiting for.
2. Nodes waiting for nothing start immediately, each as its own asyncio task.
3. When a node finishes, each outgoing edge either delivers a value or is marked dead, and the
   node at its other end counts down. At zero, that node starts.

One coroutine owns all of this state. It waits for whichever task finishes next
(`asyncio.wait(..., FIRST_COMPLETED)`) and then updates the counts, so no locks are needed. Each
node and edge is handled once: O(V + E) scheduling work. Independent branches overlap, so a run's
wall time is roughly the slowest path through the graph, not the sum of all nodes.

A **semaphore** caps how many nodes do work at once (default 8), which protects provider rate
limits and the machine. A node holds a slot only while it works, never while it waits to retry.

### Dead edges, branches and failures

An edge is dead when its source failed, was skipped, or did not produce that output. If/Else is
the main case: it fires only the taken side. A node is **skipped** when a required input got
nothing, or when it has connections and none of them delivered anything. The skip spreads down the
branch, while a Merge still runs as long as one input arrives. Skip events carry a reason:
`branch_not_taken` or `upstream_failed`.

A **failed** node does not stop the run. Its downstream nodes are skipped, independent branches
finish, and the run ends as `failed`. A node is skipped even when the failed node fed only an
optional input: an If/Else whose condition came from a failed classifier would otherwise take its
False side as if the classifier had answered. A Merge still runs when another of its inputs
delivered. A failure in one branch should not hide what the other
branches would have produced.

### Retries, timeouts and cancellation

- **Errors are split in two.** `TransientError` (rate limits, 5xx, dropped connections) and
  timeouts are retried. `NodeError` (bad input, an unusable model answer) fails at once, because
  retrying cannot help.
- **Backoff:** `backoff × 2^(attempt−1)`, capped at 30s, with jitter (×0.5–1.0), so parallel
  nodes that hit the same rate limit do not retry in lockstep. LLM and network nodes default to 3
  attempts; the rest to 1.
- **Timeouts:** each attempt runs inside `asyncio.timeout(...)`.
- **Cancellation:** cancelling the run's task cancels every running node task. Running and
  not-yet-started nodes get `node_cancelled`, and the run ends as `cancelled`. The worker
  turns a user's Stop click into this task cancellation.

### Loops

A Loop's children form a sub-graph. For each item, the same scheduler runs that sub-graph with the
Loop's "Each item" port already holding the item. Whatever reaches "Result per item" is that item's
result.

- Items run at most `concurrency` at a time, and results keep item order.
- An item whose result never arrives (filtered out by an If/Else inside the Loop) is dropped.
- The first failed item fails the Loop and cancels the rest.
- A Loop holds no semaphore slot itself, so even with one slot its children can run. Otherwise a
  Loop could wait forever for a slot it was holding: a deadlock, which a test covers.
- Child events carry an `iteration` index.

## 3. Events (`schemas.RunEvent`)

`run_started`, `node_queued`, `node_started`, `node_token`, `node_log`, `node_retrying`,
`node_succeeded`, `node_failed`, `node_skipped`, `node_cancelled`, `edge_data`, `run_finished`.

Each event has a `seq` that increases by one. That number lets a reconnecting browser ask for
everything after the last event it saw (SSE's `Last-Event-ID`), and lets replay walk the run in
order.

- `edge_data` carries the value's size and a 200-character preview, never the value itself.
  Events stay small, and the size scales the particle animation.
- LLM tokens are batched about every 40 ms: smooth to watch, and an order of magnitude fewer events
  to send and store than one per token. A test checks that the batches add up to the full reply.

## 4. Node implementations (`nodes/impl/`)

Each node is an async function `(ctx, inputs, config) -> outputs`, registered with
`@implements("type", ConfigModel)`. Inputs are converted to the port's type before the call. An
`any` output can carry anything, so for example a number arriving at a text input becomes `"42"`,
and an object arriving at a number input fails with a clear message.

LLM nodes call `ProviderRegistry.get(name).stream(...)`. Providers stream chunks and report token
usage, and cost comes from a small price table (free tiers are ₹0, but tokens are still counted).
Groq, Gemini and any OpenAI-compatible server share one provider (`openai_compat.py`), since
they all speak the OpenAI chat completions API. A provider is registered when its key is in
`apps/api/.env`. Rate limits, timeouts and 5xx answers raise `TransientError` and are retried; a
rejected key or an unknown model raises `NodeError` and fails at once.
The Structured Extractor validates the model's JSON against the user's schema. If it does not
match, it asks once more with the error explained, then fails.

## Trade-offs and alternatives

- **asyncio, not threads or processes:** nodes mostly wait on the network, so one event loop
  overlaps them cheaply. CPU-heavy work (local embeddings in 2b) will run in a thread pool.
- **Continue other branches after a failure, rather than fail fast:** you see everything that
  worked in one run. Fail-fast would save tokens. It could become a per-run option.
- **Schedule from the graph, rather than precompute levels:** level-by-level ("run all of layer
  1, then layer 2") is simpler but waits for the slowest node in each layer. Starting each node the
  moment its inputs are ready never waits for unrelated work.
- **Not in the engine yet:** per-node result caching and re-running a single node from a previous
  run's outputs (Phase 4). Both fit in at the point where a node is about to start.
