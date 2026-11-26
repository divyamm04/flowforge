"""Run-time checks for values crossing an edge. Edges are type-checked when connected, but an
`any` output can carry anything, so each input still converts or rejects what it receives."""

import json
import math
from typing import Any

from flowforge.engine.errors import NodeError
from flowforge.schemas import DataType

PREVIEW_CHARS = 200


def to_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return str(value)
    return json.dumps(value, ensure_ascii=False)


def _describe(value: Any) -> str:
    if value is None:
        return "nothing"
    if isinstance(value, bool):
        return "a boolean"
    if isinstance(value, int | float):
        return "a number"
    if isinstance(value, str):
        return "text"
    if isinstance(value, list):
        return "a list"
    if isinstance(value, dict):
        return "an object"
    return type(value).__name__


def coerce(value: Any, data_type: DataType, label: str) -> Any:
    """Converts `value` for an input of `data_type`, or raises a NodeError saying why not."""

    def fail() -> NodeError:
        return NodeError(f"{label} needs {data_type} but received {_describe(value)}")

    match data_type:
        case "any" | "json":
            return value
        case "text":
            if value is None:
                raise fail()
            return to_text(value)
        case "number":
            if isinstance(value, bool):
                raise fail()
            if isinstance(value, int | float) and math.isfinite(value):
                return value
            if isinstance(value, str):
                try:
                    number = float(value)
                except ValueError:
                    raise fail() from None
                return int(number) if number.is_integer() else number
            raise fail()
        case "boolean":
            if isinstance(value, bool):
                return value
            if isinstance(value, str) and value.strip().lower() in {"true", "false"}:
                return value.strip().lower() == "true"
            raise fail()
        case "document[]":
            if not isinstance(value, list):
                raise fail()
            docs = []
            for item in value:
                if isinstance(item, str):
                    docs.append({"text": item, "metadata": {}})
                elif isinstance(item, dict) and isinstance(item.get("text"), str):
                    docs.append(item)
                else:
                    raise fail()
            return docs
        case "embedding[]":
            if isinstance(value, list) and all(
                isinstance(v, list) and all(isinstance(x, int | float) for x in v) for v in value
            ):
                return value
            raise fail()
        case "collection" | "file":
            if isinstance(value, dict):
                return value
            raise fail()
    raise AssertionError(f"unknown data type {data_type}")


def size_of(value: Any) -> int:
    """Approximate size in bytes, used to scale the data particles on an edge."""
    try:
        return len(json.dumps(value, ensure_ascii=False, default=str).encode())
    except (TypeError, ValueError):
        return 0


def preview(value: Any) -> str:
    text = to_text(value) if not isinstance(value, str) else value
    return text if len(text) <= PREVIEW_CHARS else text[: PREVIEW_CHARS - 1] + "…"
