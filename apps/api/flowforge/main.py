import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from flowforge.api import auth, files, flows, keys, providers, runs, templates
from flowforge.api.templates import ready_llm
from flowforge.examples import seed_examples
from flowforge.nodes import NODE_TYPES
from flowforge.schemas import NodeType
from flowforge.settings import settings
from flowforge.worker import Worker

logger = logging.getLogger("flowforge")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    from flowforge.db.session import SessionLocal

    try:
        async with SessionLocal() as session:
            await seed_examples(session, ready_llm())
    except Exception:
        # A database without migrations yet should not stop the API from starting.
        logger.exception("could not seed the example flows")
    worker = (
        asyncio.create_task(Worker(SessionLocal).run_forever())
        if settings.run_worker_in_api
        else None
    )
    try:
        yield
    finally:
        if worker:
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)


app = FastAPI(title="FlowForge API", lifespan=lifespan)
app.include_router(flows.router, prefix="/api")
app.include_router(runs.router, prefix="/api")
app.include_router(providers.router, prefix="/api")
app.include_router(files.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(templates.router, prefix="/api")
app.include_router(keys.router, prefix="/api")


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/node-types")
async def node_types() -> list[NodeType]:
    return NODE_TYPES
