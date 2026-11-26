"""The execution engine: validates a flow (compile.py), then runs it as a graph of asyncio tasks
(scheduler.py). It has no HTTP, database or Redis code: callers pass in a node registry, LLM
providers and an event sink, so the same engine runs in a worker, a CLI or a test."""
