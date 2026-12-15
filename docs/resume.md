# Resume and LinkedIn

Every number below comes from `benchmarks/RESULTS.md` or the test suites. Re-measure them if the
code changes.

## Resume bullets

**FlowForge** · Python, FastAPI, asyncio, PostgreSQL, Next.js, React, TypeScript

- Built a visual AI workflow builder with a 20-node catalog and an asyncio execution engine that runs
  independent branches concurrently, with retries, timeouts, cancellation and per-run token limits.
  It ran 8 parallel branches 8.0x faster than serially, with about 40 µs of scheduling overhead per
  node.
- Streamed run events from a database-backed worker queue to the browser over server-sent events
  with resumable reconnects (p95 delivery 163 ms on Postgres). Profiled and reworked the canvas
  animations to take a 100-node run from 11–16 fps to 60 fps.
- Added node-level debugging (input and output inspection, partial re-runs with result caching,
  step-by-step replay), GitHub OAuth, and flows deployable as API endpoints with hashed keys.
  Covered by 288 automated tests (pytest, Vitest, Playwright) in GitHub Actions against SQLite and
  Postgres.

## LinkedIn post

I built FlowForge, a visual builder for AI workflows.

You drag LLM, retrieval and logic nodes onto a canvas, connect them and press Run. Then you watch
it work: nodes light up, data moves along the edges, and model output streams into each node as it
arrives. When something goes wrong, you click the node to see exactly what it received and
returned, fix it, and re-run only that node.

What I learned building it:

- **Concurrency is the easy part. Failure is the hard part.** The engine runs independent branches
  in parallel (8 branches ran 8x faster than one after another), but most of the work went into
  what happens when a node fails, times out, gets rate-limited, or the user presses Stop halfway.
- **Measure before optimising.** My first 100-node animation ran at 11–16 fps. Profiling showed
  where the time went, and the fixes took it to 60 fps.
- **Test against the real thing.** Running every example against live model APIs found five bugs
  the unit tests had missed, including a retired model name and a token limit the provider
  rejected.

It runs on free models (Groq, Gemini or a local Ollama). Stack: FastAPI, asyncio, PostgreSQL,
Next.js, React Flow.

Code: https://github.com/divyamm04/flowforge
Live demo: https://flowforge-nu.vercel.app
