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

## SQLite locally, for now
Phase 1 needs no services. Postgres arrives with the worker in Phase 2, through the same SQLAlchemy
models and Alembic migrations.
