import hashlib
import re
from collections.abc import Sequence
from pathlib import Path

import pytest

from flowforge import embeddings, vectors
from flowforge.engine.compile import compile_flow
from flowforge.engine.errors import NodeError
from flowforge.settings import settings
from tests.engine.helpers import Harness, flow, node, registry

PASSAGES = [
    "Otters are semiaquatic mammals that eat fish and shellfish along rivers and coasts.",
    "The stock market fell sharply today as investors worried about interest rates.",
    "Sea otters use rocks as tools to crack open shellfish while floating on their backs.",
]
BIG = "BAAI/bge-base-en-v1.5"


def fake_embed(texts: Sequence[str], model: str) -> list[list[float]]:
    """Counts words into buckets, so texts that share words point the same way."""
    dims = 96 if model == BIG else 64
    found = []
    for text in texts:
        vector = [0.0] * dims
        for word in re.findall(r"[a-z]+", text.lower()):
            if len(word) > 3:
                vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % dims] += 1  # noqa: S324
        found.append(vector)
    return found


@pytest.fixture(autouse=True)
def isolated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "vector_dir", tmp_path / "vectors")
    monkeypatch.setattr(embeddings, "embed_sync", fake_embed)


def ingest(collection: str = "docs", model: str | None = None) -> list[dict[str, object]]:
    model_config = {"model": model} if model else {}
    return [
        node("doc", "text_input", text="\n\n".join(PASSAGES)),
        node("split", "text_splitter", chunkSize=90, chunkOverlap=0),
        node("embed", "embeddings", **model_config),
        node("store", "vector_upsert", collection=collection),
    ]


INGEST_EDGES = [
    "doc.text > split.text",
    "split.documents > embed.documents",
    "split.documents > store.documents",
    "embed.embeddings > store.embeddings",
]


async def test_ask_a_question_about_stored_documents() -> None:
    h = Harness()
    doc = flow(
        [
            *ingest(),
            node("q", "text_input", text="Which otters use rocks as tools?"),
            node("search", "vector_search", topK=2),
        ],
        [*INGEST_EDGES, "q.text > search.query", "store.collection > search.collection"],
    )
    result = await h.run(doc)
    assert result.status == "succeeded", h.recorder.events
    assert result.outcomes["store"].outputs["collection"] == {
        "name": "docs",
        "count": 3,
        "dims": 64,
    }
    found = result.outcomes["search"].outputs["documents"]
    assert found[0]["text"].strip() == PASSAGES[2]
    assert found[0]["metadata"]["score"] > found[1]["metadata"]["score"]
    assert "market" not in result.outcomes["search"].outputs["context"]
    assert result.outcomes["search"].outputs["context"].startswith(f"[1] {PASSAGES[2]}\n\n[2] ")


async def test_storing_the_same_documents_again_replaces_them() -> None:
    for _ in range(2):
        result = await Harness().run(flow(ingest(), INGEST_EDGES))
    assert result.outcomes["store"].outputs["collection"]["count"] == 3


async def test_search_a_collection_by_name_in_a_later_run() -> None:
    await Harness().run(flow(ingest("otters"), INGEST_EDGES))
    h = Harness()
    result = await h.run(
        flow(
            [
                node("q", "text_input", text="stock market"),
                node("search", "vector_search", collection="otters", topK=1),
            ],
            ["q.text > search.query"],
        )
    )
    assert result.outcomes["search"].outputs["documents"][0]["text"].strip() == PASSAGES[1]


async def test_searching_an_empty_collection_says_what_to_do() -> None:
    h = Harness()
    doc = flow(
        [node("q", "text_input", text="hi"), node("search", "vector_search", collection="none")],
        ["q.text > search.query"],
    )
    await h.run(doc)
    error = h.recorder.of("node_failed", "search")[0].payload["error"]
    assert error == "Collection 'none' is empty. Store documents in it with Vector Upsert first."


async def test_a_different_model_is_caught() -> None:
    await Harness().run(flow(ingest(), INGEST_EDGES))
    h = Harness()
    doc = flow(
        [
            node("q", "text_input", text="otters"),
            node("search", "vector_search", collection="docs", model=BIG),
        ],
        ["q.text > search.query"],
    )
    await h.run(doc)
    error = str(h.recorder.of("node_failed", "search")[0].payload["error"])
    assert "built with 64-number vectors, but the search model gives 96" in error

    h = Harness()
    await h.run(flow(ingest(model=BIG), INGEST_EDGES))
    error = str(h.recorder.of("node_failed", "store")[0].payload["error"])
    assert "holds 64-number vectors, but these have 96" in error


def test_collection_names_are_checked_before_a_run() -> None:
    doc = flow(ingest("../../etc"), INGEST_EDGES)
    issues = compile_flow(doc, registry()).issues
    assert [(i.code, i.node_id) for i in issues] == [("invalid_config", "store")]


async def test_documents_and_embeddings_must_match() -> None:
    with pytest.raises(NodeError, match="Got 2 documents but 1 embeddings"):
        await vectors.upsert("docs", [{"text": "a"}, {"text": "b"}], [[1.0, 0.0]])
