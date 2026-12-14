import asyncio
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request

from flowforge import files
from flowforge.auth import CurrentViewer
from flowforge.schemas import FileInfo

router = APIRouter(prefix="/files", tags=["files"])


@router.post("", status_code=201)
async def upload(
    request: Request, name: Annotated[str, Query(max_length=255)], viewer: CurrentViewer
) -> FileInfo:
    """The request body is the file itself, and `name` its file name, which sets its type."""
    viewer.require_user()
    received = bytearray()
    async for chunk in request.stream():
        received.extend(chunk)
        if len(received) > files.MAX_UPLOAD_BYTES:
            raise HTTPException(
                413, f"Files can be at most {files.MAX_UPLOAD_BYTES // 1_000_000} MB"
            )
    try:
        # Reading a large PDF takes a while, so it runs off the event loop.
        return await asyncio.to_thread(files.save, name, bytes(received))
    except files.FileError as e:
        raise HTTPException(422, str(e)) from None


@router.get("/{file_id}")
async def get_file(file_id: str) -> FileInfo:
    info = files.get(file_id)
    if info is None:
        raise HTTPException(404, "File not found")
    return info
