from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from flowforge.api import files, flows, providers, runs
from flowforge.nodes import NODE_TYPES
from flowforge.runs import runs as run_manager
from flowforge.schemas import NodeType


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    # Runs live in this process, so they end with it.
    await run_manager.shutdown()


app = FastAPI(title="FlowForge API", lifespan=lifespan)
app.include_router(flows.router, prefix="/api")
app.include_router(runs.router, prefix="/api")
app.include_router(providers.router, prefix="/api")
app.include_router(files.router, prefix="/api")


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/node-types")
async def node_types() -> list[NodeType]:
    return NODE_TYPES
