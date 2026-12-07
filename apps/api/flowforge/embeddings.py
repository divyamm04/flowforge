"""Text embeddings computed on this machine with fastembed (ONNX models, no GPU needed).

A model downloads to settings.model_cache_dir on first use and then stays loaded in this process.
Embedding runs in a thread, so a long document does not stall other runs or requests.
"""

import asyncio
import os
import threading
from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING

from flowforge.engine.errors import NodeError
from flowforge.settings import settings

if TYPE_CHECKING:
    from fastembed import TextEmbedding

Vector = list[float]
BATCH_SIZE = 32

_models: dict[str, "TextEmbedding"] = {}
_lock = threading.Lock()


def is_loaded(model: str) -> bool:
    return model in _models


def _load(model: str) -> "TextEmbedding":
    with _lock:
        if model not in _models:
            # Windows often lacks symlink rights; the cache works without them, so skip the warning.
            os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
            from fastembed import TextEmbedding

            try:
                _models[model] = TextEmbedding(model, cache_dir=str(settings.model_cache_dir))
            except Exception as e:  # noqa: BLE001 - download and load errors vary by cause
                raise NodeError(
                    f"Could not load the embedding model {model}. The first run downloads it, "
                    f"so check the internet connection. ({type(e).__name__}: {e})"
                ) from None
        return _models[model]


def _embed_sync(texts: Sequence[str], model: str) -> list[Vector]:
    return [v.tolist() for v in _load(model).embed(list(texts), batch_size=BATCH_SIZE)]


# Tests swap this for a fake, so they neither download nor run a model.
embed_sync: Callable[[Sequence[str], str], list[Vector]] = _embed_sync


async def embed(texts: Sequence[str], model: str) -> list[Vector]:
    if not texts:
        return []
    return await asyncio.to_thread(embed_sync, texts, model)
