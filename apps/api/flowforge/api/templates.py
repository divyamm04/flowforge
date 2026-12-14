from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.api.flows import to_flow
from flowforge.auth import CurrentViewer
from flowforge.db import flows as store
from flowforge.db.session import get_session
from flowforge.providers.catalog import DEFAULT_MODELS
from flowforge.providers.configured import configured_providers
from flowforge.schemas import Flow, TemplateSummary
from flowforge.templates import BY_ID, DEFAULT_LLM, TEMPLATES, LLMChoice

router = APIRouter(prefix="/templates", tags=["templates"])
Session = Annotated[AsyncSession, Depends(get_session)]

# Hosted providers first: they work for anyone with a free key.
PREFERRED = ("groq", "gemini", "ollama")


def ready_llm() -> LLMChoice:
    """The first provider that is set up, so a new flow from a template can run at once."""
    for name in PREFERRED:
        try:
            configured_providers().get(name)
        except Exception:  # noqa: S112 - not set up; try the next one
            continue
        return {"provider": name, "model": DEFAULT_MODELS.get(name, DEFAULT_LLM["model"])}
    return DEFAULT_LLM


@router.get("")
async def list_templates() -> list[TemplateSummary]:
    return [
        TemplateSummary(
            id=t.id,
            name=(doc := t.document()).name,
            description=doc.description,
            node_count=len(doc.nodes),
        )
        for t in TEMPLATES
    ]


@router.post("/{template_id}", status_code=201)
async def use_template(template_id: str, viewer: CurrentViewer, session: Session) -> Flow:
    """A new flow for the viewer, built from a template with a provider that is ready."""
    template = BY_ID.get(template_id)
    if template is None:
        raise HTTPException(404, "No such template")
    row = await store.create(
        session, template.document(ready_llm()), owner_id=viewer.require_user()
    )
    return to_flow(row, viewer)
