# Architecture decisions

## Pydantic is the source of truth for node types

Node types are defined in Python, exported to JSON Schema and compiled to TypeScript by
`pnpm codegen`. The engine that executes a node must agree with the form that configures it, and
hand-written duplicates drift. A test fails when the exported JSON is stale. Alternatives: Zod as
the source (the engine is Python, so generation would point the wrong way), or OpenAPI codegen
(does not cover node config schemas).

## Connection rules are data

`ACCEPTS` maps each input type to the output types it takes, and is exported with the catalog. The
canvas and the engine therefore apply the same table. Most rules are safe widenings; `any` outputs
are allowed into most inputs and need a run-time check.

## Template variables become input ports

`{{question}}` in a prompt adds a `question` port. The regex is exported too, but the few lines that
turn matches into ports exist in both Python and TypeScript, with matching tests on each side.
Alternative: one untyped "variables" input, which hides the data flow on the canvas.

## A `collection` data type

Vector Search requires a `collection`, which only Vector Upsert produces. That edge makes search
depend on upsert. Without it a parallel scheduler could search before documents were stored.

## Loop is a container, so graphs stay acyclic

The whole graph can then be scheduled topologically, and the editor can reject any cycle.
Alternative: allow back edges, which complicates scheduling, replay and termination.

## Optimistic concurrency on save

A save carries the version it was based on and becomes `UPDATE ... WHERE version = ?`. A stale save
gets 409, so two tabs cannot overwrite each other. Alternatives: last write wins (loses work), or
CRDTs (solve live co-editing, which is not a goal).

## Drafts are validated loosely, runs strictly

Saving checks shape, size limits and that edges reference real nodes. Ports, required inputs and
cycles are checked when a flow runs, because a half-built flow must still be saveable.

## Flows are stored as JSON documents

A flow is always loaded and saved whole, and snapshots are copies. Alternative: node and edge tables,
which help only if we query across flows.

## SQLite locally, Postgres in Docker and CI

Local development needs no services. Docker Compose runs Postgres, and CI runs the backend tests
against both SQLite and Postgres, so the two cannot drift apart unnoticed.

## Containers scope connections; frames do not

A Loop's children form a sub-graph that will run once per item. A child may only connect to its
siblings and to the Loop's inner ports ("Each item" and "Result per item"), so data crosses the
boundary only through the Loop. Frames are labels only, so their children connect anywhere. Frames
are stored in their own list, not as nodes, so the engine never sees them. When a move or a template
edit makes an edge invalid, the edge is removed, a toast says so, and undo restores it.

## Undo history is a snapshot stack, not middleware

Each edit pushes the previous `{name, nodes, edges}` onto a stack. Immutable updates make a snapshot
three references, so 100 steps cost almost nothing. Edits with the same key inside one second
(typing in a field, a drag, a resize) merge into one step. Alternative: `zundo` middleware, which
records every `set`; drags and selection changes then need pausing and filtering, which was harder
to get right than the twenty lines this takes.

## Autosave, with explicit checkpoints

Edits save 1.2 seconds after they stop. At most one save is in flight; edits made during it are
saved right after. A 409 stops saving and asks for a reload, so two tabs never overwrite each other.
Version history keeps Ctrl+S checkpoints, plus one autosave every ten minutes; otherwise autosaves
would push every real checkpoint out of the 20 kept versions.

## Copy and paste through the system clipboard

Copy writes the selection as JSON to the clipboard during the browser's `copy` event, and paste
reads it during `paste`. Both work across tabs and flows without a permission prompt. A marker
string means ordinary text is never mistaken for nodes.

## Auto-layout with ELK in a web worker

ELK's layered algorithm handles ports and nested boxes (Loops and frames) and keeps edges flowing
left to right. It runs in a worker, so a large graph never blocks the UI. GSAP then moves nodes to
their new positions over 0.6 seconds, one store update per frame, which costs the same as a drag.
Alternative: dagre, which is smaller but does not lay out nested graphs.

## Heavy visuals only on the landing page

ShaderGradient, React Three Fiber, Vanta, Liquid Metal, liquid glass and Lenis appear only on the
landing page. In the editor they would compete with React Flow for the GPU during runs and break
scroll-to-zoom. The landing page measured 60 fps in every section on an Intel UHD iGPU
(`benchmarks/landing-fps.ts`). Each WebGL piece is loaded lazily, unmounts or pauses off screen, and
has a static fallback.

## three.js pinned below 0.187

ShaderGradient's shaders include `cube_uv_reflection_fragment`, which three.js 0.187 removed, so the
gradient fails to compile there. three is pinned to 0.186 until ShaderGradient updates.

## Liquid glass samples a live canvas

liquid-glass-js refracts a single html2canvas snapshot of the page. That re-renders the whole DOM,
breaks on WebGL canvases and freezes anything that moves. The adapted component copies the strip of
the hero canvas under the nav each frame and refracts that, and is plain frosted glass elsewhere.

## The engine is a library, not a service

The engine takes its node registry, providers, clock, sleep function and event sink as arguments.
Tests run real flows in milliseconds with fake backoff sleeps, the CLI runs flows from the
terminal, and the worker wraps it with the database without changing it. See
`docs/engine.md`.

## Transient and permanent errors are different exceptions

Implementations raise `TransientError` for things worth retrying and `NodeError` for things that
are not. The engine retries only the first kind (and timeouts), so a bad prompt fails once instead
of three times with growing delays.

## Run settings are separate from node config

Retries, backoff and timeout live in `settings` on each node, with defaults per node type (LLM and
network nodes retry 3 times). They apply to every node the same way, so they stay out of each
node's own config model.

## Runs are queued in the database and carried out by a worker

`POST /api/flows/{id}/runs` compiles the saved flow (a flow that cannot run gets a 422 at once) and
stores a queued run holding a snapshot of it. A separate process, `python -m flowforge.worker`
(`pnpm dev` starts one), claims queued runs, runs up to four at a time, and writes each run's
events to `run_events` in batches every 100 ms. `GET /api/runs/{id}/events` streams those rows as
server-sent events: everything so far, then new rows until `run_finished`. The event `seq` is the
SSE id, so a reconnecting browser sends `Last-Event-ID` and gets only what it missed, and a
finished run replays the same way, which is how the editor's run history shows a past run. The
editor saves before it runs, so the run matches the canvas. Alternative: WebSockets, which need
their own reconnect and replay logic, while EventSource does both.

The database is the queue, not Redis. A worker claims a run with one conditional `UPDATE ...
WHERE status = 'queued'`, so two workers never take the same run, and the same code works on
SQLite for local use and on Postgres in Docker, with nothing else to install. The API polls for new
events every 100 ms; Redis pub/sub or Postgres `LISTEN` can replace the polling if that becomes a
cost. Redis is still in `docker-compose.yml` but unused. SQLite runs in WAL mode with a busy
timeout, so the API and the worker can share the file.

Restarting the API no longer ends runs. Stop sets a flag that the worker checks twice a second.
A worker marks its runs alive every 5 seconds; any worker ends a run whose heartbeat is 30 seconds
old as failed ("the worker stopped"), and does not start it again, because a half-finished run may
already have called a webhook or stored documents. Each flow keeps its newest 50 finished runs.

## A reply that stops without an ending is retried

Gemini's OpenAI-compatible endpoint sometimes closes the connection partway through a streamed
reply, sending neither a `finish_reason` nor `[DONE]` (about one call in three while testing). A
stream that ends that way is now a `TransientError`, so the node retries instead of passing half
an answer on as if it were whole. The tokens the cut-off attempt streamed still count towards the
run's limits.

## Spending limits stop a run as it streams

Each run has a token limit and, optionally, a rupee limit: the flow's own (set from the gauge
button in the editor, stored apart from the canvas so autosave and version history leave it
alone) or else the server's (`FLOWFORGE_RUN_TOKEN_LIMIT`, 100,000 by default). Optional daily
limits count every run in the last 24 hours; a run gets the tighter of its own limit and what is
left of the day's, and once the day's is used up new runs are refused with a 429.

The engine checks the limit while tokens stream, not only when a node finishes. Before a model
call it counts the prompt's estimate (about four characters a token) and refuses the call if that
would pass the limit; it then counts each streamed piece of the reply, so a long reply stops at the
limit instead of after it, and passes what is left to the provider as `max_tokens`. That cap
matters for reasoning models, whose thinking is paid for but is not always streamed. A reply cut
off by the cap is unfinished, so its node fails rather than hand half an answer on. Once a limit is
reached, running nodes stop at their next piece, nodes not yet started are skipped
(`limit_reached`), and the run ends as failed with the reason in its `run_finished` event.

Limits are estimates in two ways: the count can pass the limit by the one piece that crossed it,
and the daily total only includes finished runs, so runs going at the same time can together pass
the day's limit. Groq, Gemini and local models are used on free tiers, so their cost is ₹0 and
only the token limits bite; prices for paid models go in `providers/pricing.py`.

## Network nodes refuse private addresses

URL Fetch, HTTP Request and Webhook resolve the host first and refuse loopback, private,
link-local and other non-public addresses, and check every redirect the same way. A flow can be
shared, so without this a flow could read services on the machine running it, such as the API
itself or a cloud metadata endpoint. `FLOWFORGE_ALLOW_PRIVATE_URLS=true` turns this off for local
development. Responses stop at 5 MB. HTTP Request passes 4xx answers on through its status
output, so a flow can branch on them, while 429 and 5xx are retried like other transient errors.
The check resolves the name before connecting, so a host that changes its DNS answer in between
(DNS rebinding) is not caught yet; pinning the resolved address would close that gap.

## Uploaded files live on disk, with text extracted at upload

`POST /api/files?name=…` takes the file as the raw request body (no multipart parser needed) and
stores three things in `apps/api/uploads`: the original, the extracted text and its metadata. The
File Upload node keeps only the file id and reads the stored text, so a run does no parsing.
Extracting at upload means a scanned PDF (no text layer; OCR is not done yet), a locked PDF or a
mislabelled file is reported when it is added, not halfway through a run. PDF text comes from
`pypdf`; DOCX is read straight from its XML; TXT and Markdown are decoded as UTF-8, UTF-16 with a
byte order mark, or cp1252. Files are capped at 20 MB, and the web server's proxy limit is raised
to 25 MB so an oversized file gets the API's message. Files no flow uses are not cleaned up yet.
Docker keeps them in the `uploads` volume, shared by the API and the worker. Object storage would
let workers run on other machines.

## Embeddings run locally; collections are files

Embeddings use fastembed, which runs ONNX models on the CPU: about 300 MB of packages instead of
PyTorch's 2 GB, no GPU and no API key. Four models are offered (MiniLM by default, 384 numbers per
text); each downloads once to `apps/api/.models`. A collection is a float32 matrix of normalized
vectors plus a JSON file of texts and metadata in `apps/api/vectors`, so search is one matrix
product and needs no database extension. That stays quick up to tens of thousands of chunks;
pgvector, already in the Docker image, is the next step past that. A document's id hashes its text
and metadata, so re-running an ingest flow replaces chunks instead of duplicating them.

Vector Search embeds the question with its own model setting, which must match the collection's;
a different vector length is reported as a model mismatch. Its collection input is optional so a
collection filled by an earlier run can be searched by name. Within one flow, connect Vector
Upsert to Vector Search: an unconnected search does not wait for the upsert.

## Run animations stay out of React's render loop

Measured on the 100-node stress test (production build, Intel UHD integrated GPU), the first
version ran at 11–16 fps during a run. A CPU profile showed why, and each fix was kept only if it
measurably helped:

- **Particles are HTML elements moved by `transform`, not SVG circles in the edge layer.** Each
  frame used to repaint the one SVG that holds all 160 edges. Now the compositor moves the dots
  with no repaint, and finished dots are pooled rather than recreated.
- **Edge paths are sampled once into a table of points.** Calling `getPointAtLength` per dot per
  frame took a third of the main thread; interpolating in a cached table is nearly free.
- **Events are applied once per frame.** A busy run sends hundreds of events a second; they are
  queued and applied in one store update per animation frame.
- **A node's run panel keeps one height.** Streamed text used to grow the node, so React Flow
  re-measured it and re-routed its edges on every token batch.
- **Glows animate opacity only**, on a pseudo-element, and counters write the DOM directly.

Result: 58–59 fps with 100 nodes, 162 edges and dozens of particles in flight
(`pnpm test:perf`, which measures a production build). Alternative considered: a canvas or WebGL
overlay for particles, which would scale further but duplicates React Flow's viewport maths; the
HTML layer was enough.

## A browser-side run preview

`Preview a run` (Ctrl+K) plays a made-up run of the current flow, timed like a real one, through
the same store and particle engine, with no model calls and no cost. It is how the stress test
measures frame rates without spending tokens, and it lets anyone see how a flow will animate
before it has API keys. The run bar marks it as a preview.

## Event streams must not be compressed

The Next.js `/api` proxy gzips responses, and a gzip stream holds bytes back until a block fills.
Server-sent events then reached the browser only when a run ended, so a long LLM run showed
nothing live. The API now sends `Cache-Control: no-cache, no-transform`, which tells compression
in between to leave the stream alone, and a test asserts the header. It went unnoticed because
short runs end before the buffer matters.

## Re-runs reuse results; they do not replay the old run

"Re-run this node" queues a new run of the flow as it is saved now, so an edited prompt takes
effect. Every node upstream of the target is seeded with its stored output from the earlier run
instead of running again, and nodes that are neither seeded nor re-run are skipped ("Not part of
this re-run"). The API refuses a re-run when an upstream node has no usable stored result (it
failed, or its output was too large to keep), rather than quietly running it again. Alternative:
re-running from the old snapshot, which would ignore the edit the user wants to test.

## Caching is opt-in and keyed by content

A node with "Cache results" reuses an output stored under a hash of its type, config and inputs,
and a version number to invalidate everything when implementations change. It is off by default
because model output varies and users should choose determinism. Nodes with side effects (HTTP
Request, Webhook, Vector Upsert) are marked not cacheable and always run.

## Replay is a pure reducer driven by a GSAP clock

The canvas state at any moment is `events.slice(0, n).reduce(applyEvent)`, so replay needs no
special state: a GSAP timeline as long as the run supplies the time, its timeScale the speed.
Playing forward applies only the newly crossed events (with particles); scrubbing back rebuilds
from the start. An earlier version tweened a playhead value and broke when the tween's start was
captured at the end; driving the canvas from `timeline.time()` removed that class of bug.

## Event timestamps use a high-resolution clock

`time.time()` advanced in steps of about a millisecond on the development machine, so a fast run's
events shared timestamps and replayed as one instant. The engine stamps events with wall time
anchored once and advanced by `perf_counter`.

## Sign-in lives in the API, not in Auth.js

The brief suggested Auth.js. Sign-in is instead a GitHub OAuth flow in FastAPI with a signed,
httpOnly session cookie. The data and its ownership checks live in the API, API keys need the
same boundary, and the web app reaches the API through its own `/api` proxy, so the cookie is
first-party with no token passing between Next.js and Python. Without GitHub credentials the app
runs in local mode with one user and no sign-in, which keeps development and tests simple.

## A guest demo of read-only examples

The five templates are seeded as examples that anyone can open, including visitors who are not
signed in. They cannot be saved or run for real (no one's tokens are spent), but Preview plays a
simulated run with the full animations, and "Make a copy" turns one into the user's own flow.
Flows of other users answer 404, not 403, so their ids are not revealed.

## Deploy as API with hashed, per-flow keys

A key belongs to one flow and is shown once; only its SHA-256 hash is stored, like a password.
`POST /api/v1/flows/{id}/run` waits for the run and returns what reached each output node, or with
`?stream=true` returns the same server-sent events the editor uses. Text Input and Manual Trigger
nodes can be set per call by node id.

## Rate limits counted from the runs table

Starting a run (from the editor, a re-run or the public API) is limited per owner per minute by
counting their recent rows in `runs`. That works across API processes with no Redis, at the cost
of one indexed query per run.
