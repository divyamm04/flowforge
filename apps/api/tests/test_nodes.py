import pytest
from httpx import AsyncClient

from flowforge.export_schemas import stale_files
from flowforge.nodes import NODE_TYPES, REGISTRY
from flowforge.nodes.base import ACCEPTS, can_connect, input_ports, template_variables
from flowforge.schemas import DataType, NodeType


@pytest.mark.parametrize("node", NODE_TYPES, ids=lambda n: n.type)
def test_ports_are_unique_and_configured(node: NodeType) -> None:
    for ports in (node.inputs, node.outputs):
        assert len({p.name for p in ports}) == len(ports)
    assert set(node.default_config) == set(node.config_schema.get("properties", {}))
    if node.dynamic_inputs_from:
        assert node.dynamic_inputs_from in node.default_config


def test_every_type_accepts_itself() -> None:
    assert all(can_connect(t, t) for t in ACCEPTS)


@pytest.mark.parametrize(
    ("source", "target", "ok"),
    [
        ("number", "text", True),
        ("text", "number", False),
        ("embedding[]", "document[]", False),
        ("any", "number", True),
        ("json", "collection", False),
    ],
)
def test_compatibility(source: DataType, target: DataType, ok: bool) -> None:
    assert can_connect(source, target) is ok


def test_template_variables_become_ports() -> None:
    assert template_variables("{{ b }} {{a}} {{b}} {{1x}}") == ["b", "a"]
    ports = input_ports(REGISTRY["llm"], {"prompt": "{{context}}: {{question}}"})
    assert [p.name for p in ports] == ["context", "question"]


def test_search_reads_a_connected_collection_or_a_named_one() -> None:
    # Optional, so a collection filled by an earlier run can be searched by name. Connecting it
    # still makes a search wait for an upsert in the same flow.
    collection = next(p for p in REGISTRY["vector_search"].inputs if p.name == "collection")
    assert not collection.required
    assert "collection" in REGISTRY["vector_search"].config_schema["properties"]


def test_generated_schemas_are_current() -> None:
    assert stale_files() == []


async def test_catalog_endpoint(client: AsyncClient) -> None:
    assert len((await client.get("/api/node-types")).json()) == len(NODE_TYPES)
