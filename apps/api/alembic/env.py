import asyncio

from sqlalchemy import Connection

from alembic import context
from flowforge.db.models import Base
from flowforge.db.session import make_engine
from flowforge.settings import settings


def run(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=Base.metadata, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()


async def main() -> None:
    engine = make_engine(settings.database_url)
    async with engine.begin() as connection:
        await connection.run_sync(run)
    await engine.dispose()


asyncio.run(main())
