from typing import Annotated

from fastapi import APIRouter, Depends

from flowforge.providers.base import ProviderRegistry
from flowforge.providers.catalog import list_providers
from flowforge.providers.configured import get_providers
from flowforge.schemas import ProviderInfo

router = APIRouter(tags=["providers"])


@router.get("/providers")
async def providers(
    registry: Annotated[ProviderRegistry, Depends(get_providers)],
) -> list[ProviderInfo]:
    """Every LLM provider, whether its key is set, and the chat models it offers."""
    return await list_providers(registry)
