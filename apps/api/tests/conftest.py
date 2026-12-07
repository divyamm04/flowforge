import asyncio
import os
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from flowforge.db.models import Base
from flowforge.db.session import get_session, get_sessions, make_engine
from flowforge.main import app
from flowforge.providers.base import ProviderRegistry
from flowforge.providers.fake import FakeProvider
from flowforge.worker import Worker

Sessions = async_sessionmaker[AsyncSession]


@pytest.fixture
async def sessions(tmp_path: Path) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    # CI also runs the suite against Postgres by setting this variable.
    url = os.environ.get("FLOWFORGE_TEST_DATABASE_URL") or (
        f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    )
    engine = make_engine(url)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)
        await connection.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    # Leave the database empty: CI applies the migrations to the same Postgres database next.
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest.fixture
async def client(sessions: async_sessionmaker[AsyncSession]) -> AsyncIterator[AsyncClient]:
    async def override() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            yield session

    app.dependency_overrides[get_session] = override
    app.dependency_overrides[get_sessions] = lambda: sessions
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


class Providers:
    def __init__(self) -> None:
        self.registry = ProviderRegistry([FakeProvider()])

    def __call__(self) -> ProviderRegistry:
        return self.registry


@pytest.fixture
def providers() -> Providers:
    return Providers()


def make_worker(sessions: Sessions, providers: Providers) -> Worker:
    return Worker(
        sessions,
        providers=providers,
        poll_seconds=0.02,
        flush_seconds=0.02,
        heartbeat_seconds=0.05,
    )


@pytest.fixture
async def worker(sessions: Sessions, providers: Providers) -> AsyncIterator[Worker]:
    w = make_worker(sessions, providers)
    task = asyncio.create_task(w.run_forever())
    yield w
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
