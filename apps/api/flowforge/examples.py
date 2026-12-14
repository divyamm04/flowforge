"""Read-only example flows, seeded from the templates when the API starts."""

from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db import flows as store
from flowforge.db.models import FlowRow
from flowforge.templates import TEMPLATES


def example_id(template_id: str) -> str:
    return f"example-{template_id}"


async def seed_examples(session: AsyncSession) -> int:
    """Adds any missing example. Existing ones are left as they are. Returns how many were added."""
    added = 0
    for template in TEMPLATES:
        if not template.example:
            continue
        flow_id = example_id(template.id)
        if await session.get(FlowRow, flow_id) is not None:
            continue
        doc = template.document()
        doc.name = f"Example: {doc.name}"
        await store.create(session, doc, example=True, flow_id=flow_id)
        added += 1
    return added
