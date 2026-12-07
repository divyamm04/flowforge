"""Vector collections stored on disk, searched by cosine similarity.

A collection is two files in settings.vector_dir: `<name>.npy`, a float32 matrix with one
normalized row per document, and `<name>.json`, the documents' ids, texts and metadata. Searching
is one matrix product, which is quick up to tens of thousands of chunks; pgvector can take over
when collections outgrow that.

A document's id is a hash of its text and metadata, so storing the same chunks again (re-running
an ingest flow) replaces them instead of adding duplicates.
"""

import asyncio
import hashlib
import json
import os
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from flowforge.engine.errors import NodeError
from flowforge.settings import settings

_NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
# One writer at a time per collection, so concurrent runs cannot lose each other's documents.
_locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


@dataclass
class Collection:
    name: str
    dims: int = 0
    ids: list[str] = field(default_factory=list)
    docs: list[dict[str, Any]] = field(default_factory=list)
    matrix: np.ndarray = field(default_factory=lambda: np.zeros((0, 0), dtype=np.float32))

    def info(self) -> dict[str, Any]:
        return {"name": self.name, "count": len(self.ids), "dims": self.dims}


def _paths(name: str) -> tuple[Path, Path]:
    if not _NAME.match(name):
        raise NodeError(f"{name!r} is not a valid collection name: use letters, digits, - and _")
    folder = Path(settings.vector_dir)
    return folder / f"{name}.npy", folder / f"{name}.json"


def document_id(doc: dict[str, Any]) -> str:
    key = json.dumps([doc["text"], doc.get("metadata", {})], sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(key.encode()).hexdigest()[:32]


def _normalize(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    return (matrix / np.where(norms == 0, 1, norms)).astype(np.float32)


def load(name: str) -> Collection | None:
    vectors, meta = _paths(name)
    if not meta.exists():
        return None
    data = json.loads(meta.read_text("utf-8"))
    matrix = np.load(vectors) if data["ids"] else np.zeros((0, data["dims"]), dtype=np.float32)
    return Collection(name, data["dims"], data["ids"], data["docs"], matrix)


def _save(collection: Collection) -> None:
    vectors, meta = _paths(collection.name)
    vectors.parent.mkdir(parents=True, exist_ok=True)
    # Write beside the target and swap, so a crash never leaves half a collection.
    tmp_vectors, tmp_meta = vectors.with_suffix(".npy.tmp"), meta.with_suffix(".json.tmp")
    with tmp_vectors.open("wb") as f:
        np.save(f, collection.matrix)
    data = {"dims": collection.dims, "ids": collection.ids, "docs": collection.docs}
    tmp_meta.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
    os.replace(tmp_vectors, vectors)
    os.replace(tmp_meta, meta)


def _upsert_sync(
    name: str, docs: list[dict[str, Any]], vectors: list[list[float]]
) -> dict[str, Any]:
    if len(docs) != len(vectors):
        raise NodeError(f"Got {len(docs)} documents but {len(vectors)} embeddings; they must match")
    if not docs:
        existing = load(name)
        return (existing or Collection(name)).info()
    incoming = _normalize(np.asarray(vectors, dtype=np.float32))
    dims = incoming.shape[1]
    collection = load(name) or Collection(name, dims, matrix=np.zeros((0, dims), np.float32))
    if collection.ids and collection.dims != dims:
        raise NodeError(
            f"Collection {name!r} holds {collection.dims}-number vectors, but these have {dims}. "
            "Use the embedding model the collection was built with, or a new collection name."
        )
    collection.dims = dims
    position = {doc_id: i for i, doc_id in enumerate(collection.ids)}
    new_rows = []
    for doc, row in zip(docs, incoming, strict=True):
        doc_id = document_id(doc)
        clean = {"text": doc["text"], "metadata": doc.get("metadata", {})}
        if doc_id in position:
            collection.matrix[position[doc_id]] = row
            collection.docs[position[doc_id]] = clean
        else:
            position[doc_id] = len(collection.ids)
            collection.ids.append(doc_id)
            collection.docs.append(clean)
            new_rows.append(row)
    if new_rows:
        collection.matrix = np.vstack([collection.matrix, np.stack(new_rows)])
    _save(collection)
    return collection.info()


async def upsert(
    name: str, docs: list[dict[str, Any]], vectors: list[list[float]]
) -> dict[str, Any]:
    _paths(name)  # check the name before waiting for the lock
    async with _locks[name]:
        return await asyncio.to_thread(_upsert_sync, name, docs, vectors)


def _search_sync(name: str, query: list[float], top_k: int) -> list[dict[str, Any]]:
    collection = load(name)
    if collection is None or not collection.ids:
        raise NodeError(
            f"Collection {name!r} is empty. Store documents in it with Vector Upsert first."
        )
    vector = _normalize(np.asarray([query], dtype=np.float32))[0]
    if vector.shape[0] != collection.dims:
        raise NodeError(
            f"Collection {name!r} was built with {collection.dims}-number vectors, but the search "
            f"model gives {vector.shape[0]}. Pick the model the collection was built with."
        )
    scores = collection.matrix @ vector
    best = np.argsort(-scores)[:top_k]
    return [
        {
            "text": collection.docs[i]["text"],
            "metadata": {**collection.docs[i]["metadata"], "score": round(float(scores[i]), 4)},
        }
        for i in best
    ]


async def search(name: str, query: list[float], top_k: int) -> list[dict[str, Any]]:
    _paths(name)
    return await asyncio.to_thread(_search_sync, name, query, top_k)
