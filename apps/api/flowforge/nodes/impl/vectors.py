"""Embeddings, Vector Upsert and Vector Search: the retrieval half of "ask your documents"."""

from collections.abc import Mapping
from typing import Any

from flowforge import embeddings, vectors
from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError
from flowforge.engine.registry import Outputs
from flowforge.nodes.definitions import EmbeddingsConfig, VectorSearchConfig, VectorUpsertConfig
from flowforge.nodes.impl.common import implements


async def _embed(ctx: NodeContext, texts: list[str], model: str) -> list[list[float]]:
    if texts and not embeddings.is_loaded(model):
        await ctx.log(f"Loading {model}. The first run downloads it, which can take a minute.")
    return await embeddings.embed(texts, model)


@implements("embeddings", EmbeddingsConfig)
async def embed_documents(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: EmbeddingsConfig
) -> Outputs:
    texts = [doc["text"] for doc in inputs["documents"]]
    found = await _embed(ctx, texts, cfg.model)
    await ctx.log(f"Embedded {len(found)} documents")
    return {"embeddings": found}


@implements("vector_upsert", VectorUpsertConfig)
async def vector_upsert(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: VectorUpsertConfig
) -> Outputs:
    info = await vectors.upsert(cfg.collection, inputs["documents"], inputs["embeddings"])
    await ctx.log(f"{cfg.collection} now holds {info['count']} documents")
    return {"collection": info}


@implements("vector_search", VectorSearchConfig)
async def vector_search(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: VectorSearchConfig
) -> Outputs:
    query = str(inputs["query"]).strip()
    if not query:
        raise NodeError("The query is empty")
    connected = inputs.get("collection")
    name = connected["name"] if isinstance(connected, dict) else cfg.collection
    [vector] = await _embed(ctx, [query], cfg.model)
    found = await vectors.search(name, vector, cfg.top_k)
    # Numbered, so a prompt can ask the model to cite which passage it used.
    context = "\n\n".join(f"[{i}] {doc['text'].strip()}" for i, doc in enumerate(found, start=1))
    return {"documents": found, "context": context}
