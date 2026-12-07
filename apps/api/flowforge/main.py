from fastapi import FastAPI

from flowforge.api import files, flows, providers, runs
from flowforge.nodes import NODE_TYPES
from flowforge.schemas import NodeType

app = FastAPI(title="FlowForge API")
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
