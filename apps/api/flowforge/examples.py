"""Read-only example flows, seeded from the templates when the API starts."""

from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.db import flows as store
from flowforge.db.models import FlowRow
from flowforge.templates import DEFAULT_LLM, TEMPLATES, LLMChoice


def example_id(template_id: str) -> str:
    return f"example-{template_id}"


async def seed_examples(session: AsyncSession, llm: LLMChoice = DEFAULT_LLM) -> int:
    """Adds any missing example and brings existing ones up to date with their template, using
    `llm` for their model nodes. Examples are read-only, so nobody's edits are lost. Returns how
    many were added."""
    added = 0
    for template in TEMPLATES:
        if not template.example:
            continue
        flow_id = example_id(template.id)
        doc = template.document(llm)
        doc.name = f"Example: {doc.name}"
        row = await session.get(FlowRow, flow_id)
        if row is None:
            await store.create(session, doc, example=True, flow_id=flow_id)
            added += 1
            continue
        fresh = store.document_fields(doc)
        if any(getattr(row, key) != value for key, value in fresh.items()):
            for key, value in fresh.items():
                setattr(row, key, value)
            row.version += 1
            await session.commit()
    return added
