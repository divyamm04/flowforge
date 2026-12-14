"""The worker: claims queued runs from the database, runs them and records their events.

Start it with `python -m flowforge.worker` (`pnpm dev` starts one). The API only queues runs and
streams events from the database, so restarting the API, or reloading it after a code change, no
longer ends a run.

The database is the queue. Workers poll for queued runs and claim one with a conditional update;
see db/runs.py. A worker marks its runs alive every few seconds, and any worker ends runs whose
heartbeat stopped, so a run never stays "running" after its worker was killed.
"""

import asyncio
import logging
import signal
import sys
import time
from collections.abc import Callable
from contextlib import suppress
from datetime import timedelta
from functools import partial
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.db import results as result_store
from flowforge.db import runs as store
from flowforge.db.models import RunRow
from flowforge.engine.compile import compile_flow
from flowforge.engine.registry import NodeRegistry
from flowforge.engine.scheduler import EngineOptions, NodeResult, run_flow
from flowforge.limits import budget_for, spending
from flowforge.nodes.registry import default_registry
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.configured import configured_providers
from flowforge.schemas import FlowDocument, RunEvent, RunLimits

logger = logging.getLogger("flowforge.worker")


class Worker:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        *,
        providers: Callable[[], ProviderRegistry] = configured_providers,
        registry: NodeRegistry | None = None,
        concurrency: int = 4,
        poll_seconds: float = 0.25,
        flush_seconds: float = 0.1,
        heartbeat_seconds: float = 5.0,
        stale_after: timedelta = timedelta(seconds=30),
    ):
        self.sessions = sessions
        self.providers = providers
        self.registry = registry or default_registry()
        self.concurrency = concurrency
        self.poll_seconds = poll_seconds
        self.flush_seconds = flush_seconds
        self.heartbeat_seconds = heartbeat_seconds
        self.stale_after = stale_after
        self.active: dict[str, asyncio.Task[None]] = {}
        self.cancelled: set[str] = set()

    async def run_forever(self) -> None:
        maintenance = asyncio.create_task(self._maintain())
        try:
            while True:
                claimed = await self._claim_while_free()
                if not claimed:
                    await asyncio.sleep(self.poll_seconds)
        finally:
            maintenance.cancel()
            await self.stop()

    async def stop(self) -> None:
        """Cancels the runs in progress; each records that it was cancelled."""
        tasks = list(self.active.values())
        for run_id in list(self.active):
            self._cancel(run_id)
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _claim_while_free(self) -> bool:
        claimed = False
        while len(self.active) < self.concurrency:
            try:
                async with self.sessions() as session:
                    run = await store.claim(session)
            except Exception:
                logger.exception("could not claim a run")
                return claimed
            if run is None:
                return claimed
            claimed = True
            logger.info("running %s (flow %s)", run.id, run.flow_id)
            task = asyncio.create_task(self._execute(run))
            self.active[run.id] = task
            task.add_done_callback(partial(self._done, run.id))
        return claimed

    def _done(self, run_id: str, _: "asyncio.Task[None]") -> None:
        self.active.pop(run_id, None)
        self.cancelled.discard(run_id)

    def _cancel(self, run_id: str) -> None:
        """Cancels a run once. The flag stays set while the run records its end, and a second
        cancel then would interrupt that write and lose the run's last events."""
        task = self.active.get(run_id)
        if task is not None and run_id not in self.cancelled:
            self.cancelled.add(run_id)
            task.cancel()

    async def _maintain(self) -> None:
        """Beats for this worker's runs, cancels those asked to stop and ends abandoned ones.
        Cancel checks run more often than heartbeats, so Stop feels immediate."""
        since_beat = self.heartbeat_seconds  # end stale runs as soon as the worker starts
        tick = min(0.5, self.heartbeat_seconds)
        while True:
            try:
                async with self.sessions() as session:
                    for run_id in await store.beat(session, list(self.active)):
                        self._cancel(run_id)
                    if since_beat >= self.heartbeat_seconds:
                        since_beat = 0
                        for run_id in await store.fail_stale(session, self.stale_after):
                            logger.warning("ended %s: its worker stopped", run_id)
            except Exception:
                logger.exception("worker maintenance failed")
            await asyncio.sleep(tick)
            since_beat += tick

    async def _execute(self, run: RunRow) -> None:
        pending: list[RunEvent] = []
        results: list[NodeResult] = []
        finished: dict[str, Any] = {}
        last_seq = 0

        async def sink(event: RunEvent) -> None:
            nonlocal last_seq
            last_seq = event.seq
            pending.append(event)
            if event.type == "run_finished":
                finished.update(event.payload)

        async def on_result(result: NodeResult) -> None:
            results.append(result)

        async def flush(final: bool = False) -> None:
            batch = pending[:]
            done = results[:]
            async with self.sessions() as session:
                await store.append(session, batch)
                await result_store.save(session, run.id, done)
                if final:
                    status = str(finished.get("status") or "failed")
                    error = finished.get("error")
                    await store.finish(session, run.id, status, finished, error and str(error))
                await session.commit()
            # Dropped only once written, so a failed write is tried again with the next batch.
            del pending[: len(batch)]
            del results[: len(done)]

        stopping = asyncio.Event()

        async def flush_often() -> None:
            while not stopping.is_set():
                with suppress(TimeoutError):
                    await asyncio.wait_for(stopping.wait(), self.flush_seconds)
                if (pending or results) and not stopping.is_set():
                    try:
                        await flush()
                    except IntegrityError:
                        logger.info("run %s was deleted with its flow; stopping it", run.id)
                        pending.clear()
                        self._cancel(run.id)
                        return
                    except Exception:
                        logger.exception("could not record events of %s", run.id)

        flusher = asyncio.create_task(flush_often())
        try:
            await self._run(run, sink, on_result)
        except asyncio.CancelledError:
            pass  # The engine has recorded run_finished with status "cancelled".
        except Exception as e:
            logger.exception("run %s crashed", run.id)
            if not finished:
                await sink(_finished(run.id, last_seq + 1, "failed", f"The run crashed: {e}"))
        finally:
            # The flusher finishes the write it is in, so no batch is written twice or lost.
            stopping.set()
            await flusher
            if not finished:
                await sink(_finished(run.id, last_seq + 1, "failed", "The run ended unexpectedly"))
            try:
                await flush(final=True)
            except IntegrityError:
                logger.info("run %s was deleted with its flow", run.id)
            except Exception:
                logger.exception("could not record the end of %s", run.id)

    async def _run(
        self,
        run: RunRow,
        sink: Callable[[RunEvent], Any],
        on_result: Callable[[NodeResult], Any] | None = None,
    ) -> None:
        doc = FlowDocument.model_validate(run.snapshot)
        compiled = compile_flow(doc, self.registry)
        if compiled.flow is None:
            # The flow compiled when it was queued, so the node types changed since.
            message = compiled.issues[0].message
            await sink(_finished(run.id, 1, "failed", f"This flow cannot run: {message}"))
            return
        async with self.sessions() as session:
            spent = await spending(session)
        budget = budget_for(RunLimits.model_validate(run.limits or {}), spent)
        options = EngineOptions(
            registry=self.registry,
            providers=self.providers(),
            budget=budget,
            on_result=on_result,
            cache=result_store.DbCache(self.sessions),
            seed=run.seed or {},
            rerun=set(run.rerun) if run.rerun is not None else None,
        )
        await run_flow(compiled.flow, run_id=run.id, sink=sink, options=options)


def _finished(run_id: str, seq: int, status: str, error: str) -> RunEvent:
    payload: dict[str, Any] = {
        "status": status,
        "durationMs": 0,
        "tokensIn": 0,
        "tokensOut": 0,
        "error": error,
    }
    return RunEvent(run_id=run_id, seq=seq, ts=time.time(), type="run_finished", payload=payload)


async def main() -> None:
    from flowforge.db.session import SessionLocal, engine

    worker = Worker(SessionLocal)
    task = asyncio.create_task(worker.run_forever())
    if sys.platform != "win32":
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, task.cancel)
    logger.info("worker started, running up to %d runs at once", worker.concurrency)
    try:
        await task
    except asyncio.CancelledError:
        pass
    finally:
        await engine.dispose()
        logger.info("worker stopped")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    with suppress(KeyboardInterrupt):
        asyncio.run(main())
