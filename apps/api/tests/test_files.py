import io
import zipfile
from pathlib import Path

import pytest
from httpx import AsyncClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from flowforge import files
from flowforge.settings import settings
from tests.engine.helpers import Harness, flow, node


@pytest.fixture(autouse=True)
def upload_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(settings, "upload_dir", tmp_path / "uploads")
    return tmp_path / "uploads"


def pdf(text: str | None = "Hello from a PDF", password: str | None = None) -> bytes:
    """A one-page PDF. With no text it is like a scan: a page with nothing to extract."""
    writer = PdfWriter()
    page = writer.add_blank_page(300, 200)
    if text is not None:
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        fonts = DictionaryObject({NameObject("/F1"): writer._add_object(font)})
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): fonts})
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 20 100 Td ({text}) Tj ET".encode())
        page[NameObject("/Contents")] = writer._add_object(stream)
    if password:
        writer.encrypt(password)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def docx(*paragraphs: str) -> bytes:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = f'<?xml version="1.0"?><w:document xmlns:w="{ns}"><w:body>{body}</w:body></w:document>'
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("word/document.xml", xml)
    return out.getvalue()


@pytest.mark.parametrize(
    ("name", "data", "text"),
    [
        ("report.pdf", pdf(), "Hello from a PDF"),
        ("notes.docx", docx("First paragraph", "Second one"), "First paragraph\nSecond one"),
        ("readme.md", b"# Title\r\nBody\n", "# Title\nBody"),
        ("wide.txt", "hé".encode("utf-16"), "hé"),
        ("bom.txt", "﻿café".encode(), "café"),
        ("old.txt", "caf\xe9".encode("cp1252"), "café"),
    ],
)
def test_text_is_extracted_from_each_kind(name: str, data: bytes, text: str) -> None:
    assert files.extract_text(name, data) == text


@pytest.mark.parametrize(
    ("name", "data", "message"),
    [
        ("scan.pdf", pdf(None), "scan.pdf has no text to read. It may be a scan"),
        ("locked.pdf", pdf(password="pw"), "This PDF is protected with a password"),  # noqa: S106
        ("fake.pdf", b"hello", "This file is named .pdf but is not a PDF"),
        ("fake.docx", b"hello", "This file is named .docx but is not a Word document"),
        ("photo.png", b"\x89PNG", "photo.png is not a PDF, DOCX, TXT or Markdown file"),
        ("empty.txt", b"  \n", "empty.txt is empty"),
    ],
)
def test_unusable_files_explain_why(name: str, data: bytes, message: str) -> None:
    with pytest.raises(files.FileError) as caught:
        files.extract_text(name, data)
    assert str(caught.value).startswith(message)


def stored(directory: Path) -> list[str]:
    return sorted(p.name for p in directory.iterdir())


async def test_upload_then_read_back(client: AsyncClient, upload_dir: Path) -> None:
    response = await client.post("/api/files", params={"name": "../../report.pdf"}, content=pdf())
    assert response.status_code == 201, response.text
    info = response.json()
    assert info["name"] == "report.pdf"  # only the file name is kept, never a path
    assert info["contentType"] == "application/pdf"
    assert (info["chars"], info["preview"]) == (16, "Hello from a PDF")
    assert stored(upload_dir) == [
        info["id"],
        f"{info['id']}.json",
        f"{info['id']}.txt",
    ]
    assert (await client.get(f"/api/files/{info['id']}")).json() == info


async def test_uploads_that_cannot_be_used_are_refused(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    bad = await client.post("/api/files", params={"name": "scan.pdf"}, content=pdf(None))
    assert bad.status_code == 422 and "OCR" in bad.json()["detail"]
    monkeypatch.setattr(files, "MAX_UPLOAD_BYTES", 10)
    big = await client.post("/api/files", params={"name": "a.txt"}, content=b"x" * 11)
    assert big.status_code == 413


async def test_unknown_and_malformed_ids_are_not_found(client: AsyncClient) -> None:
    assert (await client.get("/api/files/" + "0" * 32)).status_code == 404
    assert (await client.get("/api/files/..%2F..%2Fflowforge.db")).status_code == 404


async def test_the_node_outputs_the_text_and_a_reference() -> None:
    info = files.save("notes.docx", docx("Alpha", "Beta"))
    h = Harness()
    result = await h.run(flow([node("f", "file_upload", fileId=info.id)], []))
    outputs = result.outcomes["f"].outputs
    assert outputs["text"] == "Alpha\nBeta"
    assert outputs["file"] == {
        "id": info.id,
        "name": "notes.docx",
        "contentType": files.DOCX,
        "size": info.size,
        "chars": 10,
        "createdAt": outputs["file"]["createdAt"],
    }


async def test_the_node_explains_a_missing_file() -> None:
    h = Harness()
    await h.run(flow([node("f", "file_upload", fileId="f" * 32)], []))
    error = h.recorder.of("node_failed", "f")[0].payload["error"]
    assert error == "This file is no longer stored. Upload it again."
    await h.run(flow([node("g", "file_upload")], []))
    assert h.recorder.of("node_failed", "g")[0].payload["error"] == (
        "Choose a file in the node's settings"
    )
