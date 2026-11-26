"""A small JSONPath subset: $, .key, ['key'], [0], [-1] and [*] (which returns a list)."""

import re
from typing import Any

from flowforge.engine.errors import NodeError

_STEP = re.compile(r"\.([A-Za-z_][\w-]*)|\.\*|\[(-?\d+)\]|\[\*\]|\[['\"]([^'\"]+)['\"]\]")


def select(data: Any, path: str) -> Any:
    path = path.strip()
    if not path.startswith("$"):
        raise NodeError("A path starts with $, for example $.items[0].title")
    current: list[Any] = [data]
    many = False
    pos = 1
    while pos < len(path):
        match = _STEP.match(path, pos)
        if not match:
            raise NodeError(f"Cannot read the path from {path[pos:]!r}")
        key, index, quoted = match.groups()
        step = match.group(0)
        nxt: list[Any] = []
        for value in current:
            if step in (".*", "[*]"):
                many = True
                if isinstance(value, list):
                    nxt.extend(value)
                elif isinstance(value, dict):
                    nxt.extend(value.values())
            elif index is not None:
                if isinstance(value, list) and -len(value) <= int(index) < len(value):
                    nxt.append(value[int(index)])
            else:
                name = key if key is not None else quoted
                if isinstance(value, dict) and name in value:
                    nxt.append(value[name])
        if not nxt and not many:
            raise NodeError(f"Nothing at {path[: match.end()]}")
        current = nxt
        pos = match.end()
    return current if many else current[0]
