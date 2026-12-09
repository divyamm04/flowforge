# FlowForge

A visual AI workflow builder. Work in progress: build a flow in the editor and press Run (or
Ctrl+Enter) to watch it work live: nodes glow while running, data travels along the edges as
particles, LLM output streams into its node, and a bar tracks progress, time, tokens and cost. LLM
nodes use Groq or Gemini when their keys are in `apps/api/.env` (see `.env.example`), or a local
Ollama.

Without any keys, **Preview a run** in the command palette (Ctrl+K) plays a simulated run with the
same animations, and `pnpm try-flow <flow id> --fake-llm` runs a flow in the terminal.

## Run locally

Needs Node 22+, pnpm 10 and Python 3.12.

```
pnpm install
pnpm run setup
pnpm dev
```

`pnpm dev` applies database migrations, then starts the API, the worker that carries out runs, and
the web app. Keep that terminal open while you use the app. Runs keep going when the API restarts,
each flow's recent runs are under the history button in the editor, and the gauge button
sets how many tokens a run may spend (100,000 unless changed; see `.env.example` for daily limits). Open http://localhost:3100 for the landing page and
http://localhost:3100/flows for the editor. API docs are at http://localhost:8000/docs.

### With Docker

```
docker compose up --build
```

This runs Postgres (with pgvector), Redis, the API, a worker and the web app on the same ports.

## Checks

```
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm test:perf
```

`pnpm test:perf` builds the web app for production and measures the frame rate of a 100-node run
preview; run it alone, with `pnpm dev` stopped. In the editor, Ctrl+K → "Show or hide the FPS
meter" and "Create a 100-node stress test flow" do the same by hand.

Run `pnpm exec playwright install chromium` once before the end-to-end tests. Run `pnpm codegen`
after changing node types or wire models in Python. `pnpm format` applies Prettier.

## Where things are

- `apps/api`: FastAPI, SQLAlchemy and Alembic. Node types are defined in `flowforge/nodes`; the
  worker is `flowforge/worker.py`.
- `apps/web`: Next.js. The editor is in `src/features/editor`, the landing page in
  `src/features/landing`.
- `packages/shared`: types and the node catalog, generated from the Python models.
- `docs/decisions.md`: why things are built the way they are.

Third-party code: `apps/web/src/vendor` holds components from React Bits (MIT + Commons Clause)
and the license for the liquid-glass shader adapted from liquid-glass-js (MIT).
