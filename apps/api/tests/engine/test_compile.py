from httpx import AsyncClient

from flowforge.engine.compile import compile_flow
from flowforge.nodes.base import Config, define, out
from tests.engine.helpers import flow, node, registry


def codes(doc_nodes: list[dict[str, object]], edges: list[str]) -> list[tuple[str, str | None]]:
    issues = compile_flow(flow(doc_nodes, edges), registry()).issues
    return [(i.code, i.node_id or i.edge_id) for i in issues]


def test_a_valid_flow_compiles() -> None:
    result = compile_flow(
        flow([node("a", "text_input"), node("b", "text_output")], ["a.text > b.text"]), registry()
    )
    assert result.issues == [] and result.flow is not None
    assert result.flow.nodes["b"].settings.timeout_seconds == 60


def test_empty_flow() -> None:
    assert codes([], []) == [("empty", None)]


def test_unconnected_required_input() -> None:
    assert codes([node("out", "text_output")], []) == [("missing_input", "out")]


def test_template_variables_are_required_inputs() -> None:
    issues = compile_flow(flow([node("t", "template", template="{{a}}")], []), registry()).issues
    assert issues[0].message == "a needs a connection"


def test_type_mismatch_is_reported_on_the_edge() -> None:
    found = codes([node("a", "text_input"), node("e", "embeddings")], ["a.text > e.documents"])
    assert ("type_mismatch", "e0") in found


def test_invalid_config_names_the_field() -> None:
    issues = compile_flow(
        flow([node("s", "text_splitter", chunkSize=100, chunkOverlap=200)], []), registry()
    ).issues
    assert issues[0].message == "Chunk overlap must be smaller than chunk size"
    issues = compile_flow(flow([node("l", "llm", temperature=5)], []), registry()).issues
    assert issues[0].message == "Temperature: Input should be less than or equal to 2"


def test_cycles_are_found() -> None:
    found = codes(
        [node("a", "probe"), node("b", "probe"), node("c", "probe")],
        ["a.out > b.in", "b.out > c.in", "c.out > a.in"],
    )
    assert sorted(found) == [("cycle", "a"), ("cycle", "b"), ("cycle", "c")]


def test_loop_edges_are_not_cycles_but_crossing_is_refused() -> None:
    loop_nodes = [node("loop", "loop"), node("in", "probe", parent="loop"), node("x", "probe")]
    ok = ["x.out > loop.items", "loop.item > in.in", "in.out > loop.result"]
    assert codes(loop_nodes, ok) == []
    assert ("crosses_loop", "e3") in codes(loop_nodes, [*ok, "x.out > in.in"])


def test_unknown_and_unimplemented_types() -> None:
    todo = define(
        "todo", "data", "Todo", "Not built yet", "Type", Config, outputs=[out("o", "any")]
    )
    known = registry()
    known.add(todo, Config, None)
    issues = compile_flow(flow([node("a", "nope"), node("b", "todo")], []), known).issues
    assert [(i.code, i.node_id) for i in issues] == [
        ("unknown_type", "a"),
        ("not_implemented", "b"),
    ]


def test_single_inputs_take_one_edge() -> None:
    found = codes(
        [node("a", "text_input"), node("b", "text_input"), node("o", "text_output")],
        ["a.text > o.text", "b.text > o.text"],
    )
    assert found == [("too_many_inputs", "o")]


async def test_validate_endpoint(client: AsyncClient) -> None:
    body = {"name": "x", "nodes": [node("out", "text_output")]}
    response = await client.post("/api/flows/validate", json=body)
    assert response.status_code == 200
    assert response.json()["issues"] == [
        {
            "code": "missing_input",
            "message": "Text needs a connection",
            "nodeId": "out",
            "edgeId": None,
        }
    ]
