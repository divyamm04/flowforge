from collections.abc import AsyncIterator
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from flowforge.settings import settings


def async_url(url: str) -> str:
    """Accepts a database URL as hosts hand it out (postgres://...?sslmode=require) and returns
    one the async driver understands (postgresql+asyncpg://...?ssl=require)."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            url = "postgresql+asyncpg://" + url[len(prefix) :]
    if url.startswith("postgresql+asyncpg://"):
        url = url.replace("sslmode=", "ssl=").replace("&channel_binding=require", "")
    return url


def make_engine(url: str) -> AsyncEngine:
    engine = create_async_engine(async_url(url), pool_pre_ping=True)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine.sync_engine, "connect")
        def _configure(connection: Any, _record: Any) -> None:
            connection.execute("PRAGMA foreign_keys=ON")
            # The API and the worker share the file: WAL lets one read while the other writes,
            # and busy_timeout makes a writer wait for the other instead of failing.
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA busy_timeout=5000")

    return engine


engine = make_engine(settings.database_url)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


def get_sessions() -> async_sessionmaker[AsyncSession]:
    """For work that outlives a request, such as an event stream, which opens a session per read."""
    return SessionLocal
