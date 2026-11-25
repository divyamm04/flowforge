# FlowForge

A visual AI workflow builder. Work in progress: the editor works, flows do not run yet.

## Run locally

Needs Node 22+, pnpm 10 and Python 3.12.

```
pnpm install
pnpm run setup
pnpm dev
```

Open http://localhost:3000. API docs are at http://localhost:8000/docs.

## Checks

```
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

Run `pnpm exec playwright install chromium` once before the end-to-end test. Run `pnpm codegen`
after changing node types or wire models in Python.
