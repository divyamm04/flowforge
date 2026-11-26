import pytest

from flowforge.engine.errors import NodeError
from flowforge.engine.values import coerce, preview
from flowforge.nodes.impl.basic import evaluate
from flowforge.nodes.impl.common import parse_json_reply, render
from flowforge.nodes.impl.jsonpath import select
from flowforge.nodes.impl.llm import match_label
from flowforge.nodes.impl.splitter import split_text


def test_coerce() -> None:
    assert coerce(3, "text", "Text") == "3"
    assert coerce({"a": 1}, "text", "Text") == '{"a": 1}'
    assert coerce("2.5", "number", "N") == 2.5
    assert coerce(["x"], "document[]", "Docs") == [{"text": "x", "metadata": {}}]
    with pytest.raises(NodeError, match="N needs number but received text"):
        coerce("abc", "number", "N")
    with pytest.raises(NodeError, match="needs number but received a boolean"):
        coerce(True, "number", "N")


def test_preview_truncates() -> None:
    assert len(preview("x" * 500)) == 200


def test_render() -> None:
    assert render("{{ a }} and {{b}}", {"a": 1, "b": [2]}) == "1 and [2]"
    with pytest.raises(NodeError, match="Nothing arrived"):
        render("{{c}}", {})


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("$", {"items": [{"t": "a"}, {"t": "b"}]}),
        ("$.items[0].t", "a"),
        ("$.items[-1]['t']", "b"),
        ("$.items[*].t", ["a", "b"]),
    ],
)
def test_json_path(path: str, expected: object) -> None:
    assert select({"items": [{"t": "a"}, {"t": "b"}]}, path) == expected


def test_json_path_errors() -> None:
    with pytest.raises(NodeError, match="Nothing at"):
        select({"a": 1}, "$.b")
    with pytest.raises(NodeError, match="starts with"):
        select({}, "a.b")


def test_splitter_covers_the_text_with_overlap_and_prefers_boundaries() -> None:
    text = " ".join(f"Sentence number {i} is here." for i in range(60))
    spans = split_text(text, 200, 40)
    assert spans[0][0] == 0 and spans[-1][1] == len(text)
    assert all(end - start <= 200 for start, end in spans)
    assert all(a[1] > b[0] for a, b in zip(spans, spans[1:], strict=False))  # overlap
    assert all(text[end - 1] in " ." for _, end in spans[:-1])  # cut at a boundary
    assert split_text("   ", 100, 10) == []


def test_evaluate() -> None:
    assert evaluate("10", "greater_than", "9")
    assert evaluate(" yes ", "equals", "yes")
    assert evaluate(["a", "b"], "contains", "b")
    assert not evaluate("false", "truthy", "")
    with pytest.raises(NodeError):
        evaluate("x", "less_than", "3")


def test_reply_parsing() -> None:
    assert parse_json_reply('Here: {"a": [1]} thanks') == {"a": [1]}
    assert match_label("  'Spam'. ", ["urgent", "spam"]) == "spam"
    assert match_label("It is urgent, not spam", ["urgent", "spam"]) is None
