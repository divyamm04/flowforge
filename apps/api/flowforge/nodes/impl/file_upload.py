"""File Upload: the text extracted from a file uploaded in the editor."""

import asyncio
from collections.abc import Mapping
from typing import Any

from flowforge import files
from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError
from flowforge.engine.registry import Outputs
from flowforge.nodes.definitions import FileUploadConfig
from flowforge.nodes.impl.common import implements


@implements("file_upload", FileUploadConfig)
async def file_upload(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: FileUploadConfig
) -> Outputs:
    if not cfg.file_id:
        raise NodeError("Choose a file in the node's settings")
    info = files.get(cfg.file_id)
    if info is None:
        raise NodeError("This file is no longer stored. Upload it again.")
    try:
        text = await asyncio.to_thread(files.read_text, cfg.file_id)
    except files.FileError as e:
        raise NodeError(str(e)) from None
    reference = info.model_dump(mode="json", by_alias=True, exclude={"preview"})
    return {"text": text, "file": reference}
