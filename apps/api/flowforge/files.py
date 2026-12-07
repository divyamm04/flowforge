"""Uploaded files: stored on disk, with their text extracted once at upload.

Each file is three entries in settings.upload_dir: the original bytes (`<id>`), the extracted
text (`<id>.txt`) and metadata (`<id>.json`). Extracting at upload means a file that has no
text, such as a scanned PDF, is reported when it is added rather than in the middle of a run.
"""

import codecs
import io
import json
import re
import zipfile
from datetime import UTC, datetime
from pathlib import Path, PurePath
from uuid import uuid4
from xml.etree import ElementTree

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from flowforge.schemas import FileInfo
from flowforge.settings import settings

MAX_UPLOAD_BYTES = 20_000_000
# A DOCX is a zip; its text part may not unpack to more than this (a zip bomb guard).
MAX_UNPACKED_BYTES = 50_000_000
PREVIEW_CHARS = 400
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
KINDS = {
    ".pdf": "application/pdf",
    ".docx": DOCX,
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
}
_ID = re.compile(r"^[0-9a-f]{32}$")
_WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class FileError(ValueError):
    """A file that cannot be used, with a reason the user can act on."""


def _dir() -> Path:
    path = Path(settings.upload_dir)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _path(file_id: str, suffix: str = "") -> Path:
    # Ids are generated here, but they arrive from requests and flows, so they are checked before
    # they become part of a path.
    if not _ID.match(file_id):
        raise FileError("Not a valid file id")
    return _dir() / f"{file_id}{suffix}"


def extract_text(name: str, data: bytes) -> str:
    suffix = PurePath(name).suffix.lower()
    if suffix not in KINDS:
        raise FileError(f"{name} is not a PDF, DOCX, TXT or Markdown file")
    if suffix == ".pdf":
        text = _pdf_text(data)
    elif suffix == ".docx":
        text = _docx_text(data)
    else:
        text = _decode(data)
    text = text.replace("\r\n", "\n").strip()
    if not text:
        if suffix == ".pdf":
            raise FileError(
                f"{name} has no text to read. It may be a scan; scanned PDFs need OCR, "
                "which FlowForge does not do yet."
            )
        raise FileError(f"{name} is empty")
    return text


def _decode(data: bytes) -> str:
    # UTF-16 only with its byte order mark: almost any bytes "decode" as UTF-16, into nonsense.
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        # Older Windows editors save in cp1252; it is the likeliest encoding that is not UTF-8.
        return data.decode("cp1252", errors="replace")


def _pdf_text(data: bytes) -> str:
    if not data.startswith(b"%PDF"):
        raise FileError("This file is named .pdf but is not a PDF")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise FileError("This PDF is protected with a password")
        pages = [page.extract_text() or "" for page in reader.pages]
    except PdfReadError as e:
        raise FileError(f"This PDF could not be read: {e}") from None
    return "\n\n".join(p.strip() for p in pages if p.strip())


def _docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > MAX_UNPACKED_BYTES:
                raise FileError("This document is too large once unpacked")
            xml = archive.read(info)
    except (zipfile.BadZipFile, KeyError):
        raise FileError("This file is named .docx but is not a Word document") from None
    # The XML comes from the upload. Python's expat refuses entity expansion attacks, and
    # ElementTree never fetches external entities, so parsing it directly is safe.
    root = ElementTree.fromstring(xml)  # noqa: S314
    paragraphs = []
    for paragraph in root.iter(f"{_WORD}p"):
        parts = []
        for node in paragraph.iter():
            if node.tag == f"{_WORD}t" and node.text:
                parts.append(node.text)
            elif node.tag == f"{_WORD}tab":
                parts.append("\t")
            elif node.tag in (f"{_WORD}br", f"{_WORD}cr"):
                parts.append("\n")
        paragraphs.append("".join(parts))
    return "\n".join(paragraphs)


def save(name: str, data: bytes) -> FileInfo:
    """Extracts the text and stores the file. Raises FileError for files that cannot be used."""
    name = PurePath(name.replace("\\", "/")).name.strip() or "file"
    if len(data) > MAX_UPLOAD_BYTES:
        raise FileError(f"Files can be at most {MAX_UPLOAD_BYTES // 1_000_000} MB")
    text = extract_text(name, data)
    info = FileInfo(
        id=uuid4().hex,
        name=name[:200],
        content_type=KINDS[PurePath(name).suffix.lower()],
        size=len(data),
        chars=len(text),
        preview=text[:PREVIEW_CHARS],
        created_at=datetime.now(UTC),
    )
    _path(info.id).write_bytes(data)
    _path(info.id, ".txt").write_text(text, "utf-8")
    _path(info.id, ".json").write_text(info.model_dump_json(by_alias=True), "utf-8")
    return info


def get(file_id: str) -> FileInfo | None:
    try:
        meta = _path(file_id, ".json")
    except FileError:
        return None
    if not meta.exists():
        return None
    return FileInfo.model_validate(json.loads(meta.read_text("utf-8")))


def read_text(file_id: str) -> str:
    path = _path(file_id, ".txt")
    if not path.exists():
        raise FileError("This file is no longer stored. Upload it again.")
    return path.read_text("utf-8")
