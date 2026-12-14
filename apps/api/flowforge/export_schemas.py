"""Export the node catalog and wire schemas for packages/shared.

Run with: python -m flowforge.export_schemas
"""

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel
from pydantic.json_schema import models_json_schema

from flowforge import schemas
from flowforge.nodes import NODE_TYPES
from flowforge.nodes.base import ACCEPTS, VARIABLE_PATTERN

OUT_DIR = Path(__file__).resolve().parents[3] / "packages/shared/src/generated"
MODELS: list[type[BaseModel]] = [
    schemas.NodeType,
    schemas.FlowDocument,
    schemas.FlowUpdate,
    schemas.Flow,
    schemas.FlowSummary,
    schemas.FlowVersionSummary,
    schemas.ValidationResult,
    schemas.RunEvent,
    schemas.NodeInspection,
    schemas.RerunRequest,
    schemas.Me,
    schemas.TemplateSummary,
    schemas.ApiKey,
    schemas.ApiKeyCreated,
    schemas.PublicRunRequest,
    schemas.PublicRunResult,
    schemas.RunCreated,
    schemas.RunSummary,
    schemas.RunLimits,
    schemas.Spending,
    schemas.ProviderInfo,
    schemas.FileInfo,
]


def render() -> dict[str, str]:
    _, wire = models_json_schema([(m, "serialization") for m in MODELS], by_alias=True)
    catalog: dict[str, Any] = {
        "accepts": ACCEPTS,
        "variablePattern": VARIABLE_PATTERN,
        "nodeTypes": [n.model_dump(mode="json", by_alias=True) for n in NODE_TYPES],
    }
    return {
        "wire.schema.json": json.dumps(wire, indent=2) + "\n",
        "catalog.json": json.dumps(catalog, indent=2) + "\n",
    }


def stale_files() -> list[str]:
    return [
        name
        for name, text in render().items()
        if not (OUT_DIR / name).exists() or (OUT_DIR / name).read_text("utf-8") != text
    ]


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, text in render().items():
        (OUT_DIR / name).write_text(text, "utf-8", newline="\n")


if __name__ == "__main__":
    main()
