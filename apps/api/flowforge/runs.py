"""Runs flows inside the API process and keeps each run's events so browsers can follow it.

This stands in for the worker planned in 2b (Redis and Postgres): runs end when the API restarts
and only the most recent ones are kept. The engine and the event stream stay the same when the
worker replaces this module.
"""

import asyncio
import logging
from collections import OrderedDict
from collections.abc import AsyncIterator
from uuid import uuid4

from flowforge.engine.compile import CompiledFlow
from flowforge.engine.scheduler import EngineOptions, run_flow
from flowforge.schemas import RunEvent

logger = logging.getLogger(__name__)

KEEP_FINISHED = 50
KEEPALIVE_SECONDS = 15.0


class Run:
    def __init__(self, run_id: str, flow_id: str):
        self.id = run_id
        self.flow_id = flow_id
        self.events: list[RunEvent] = []
        self.done = False
        self.task: asyncio.Task[None] | None = None
        self._changed = asyncio.Event()

    async def record(self, event: RunEvent) -> None:
        self.events.append(event)
        self._wake()

    def finish(self) -> None:
        self.done = True
        self._wake()

    def _wake(self) -> None:
        # Each change sets the current event and starts a new one, so every follower wakes once.
        changed, self._changed = self._changed, asyncio.Event()
        changed.set()

    async def follow(
        self, after: int = 0, keepalive: float = KEEPALIVE_SECONDS
    ) -> AsyncIterator[RunEvent | None]:
        """Yields the events after seq `after`, then new ones until the run ends. Yields None when
        nothing happened for `keepalive` seconds, so the caller can keep the connection open."""
        # seq starts at 1 and increases by one, so it doubles as a list position.
        position = max(0, after)
        while True:
            while position < len(self.events):
                yield self.events[position]
                position += 1
            if self.done:
                return
            changed = self._changed
            try:
                await asyncio.wait_for(changed.wait(), keepalive)
            except TimeoutError:
                yield None


class RunManager:
    def __init__(self, keep_finished: int = KEEP_FINISHED):
        self._runs: OrderedDict[str, Run] = OrderedDict()
        self._keep_finished = keep_finished

    def start(self, flow: CompiledFlow, flow_id: str, options: EngineOptions) -> Run:
        run = Run(uuid4().hex, flow_id)
        self._runs[run.id] = run
        run.task = asyncio.create_task(self._execute(run, flow, options))
        self._prune()
        return run

    def get(self, run_id: str) -> Run | None:
        return self._runs.get(run_id)

    def cancel(self, run_id: str) -> bool:
        run = self._runs.get(run_id)
        if run is None or run.task is None or run.done:
            return False
        run.task.cancel()
        return True

    async def shutdown(self) -> None:
        tasks = [r.task for r in self._runs.values() if r.task and not r.done]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _execute(self, run: Run, flow: CompiledFlow, options: EngineOptions) -> None:
        try:
            await run_flow(flow, run_id=run.id, sink=run.record, options=options)
        except asyncio.CancelledError:
            pass  # The engine has already sent run_finished with status "cancelled".
        except Exception:
            logger.exception("run %s crashed", run.id)
        finally:
            run.finish()

    def _prune(self) -> None:
        finished = [r.id for r in self._runs.values() if r.done]
        for run_id in finished[: max(0, len(finished) - self._keep_finished)]:
            del self._runs[run_id]


runs = RunManager()
