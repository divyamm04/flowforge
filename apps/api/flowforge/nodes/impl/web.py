"""Nodes that reach the network: URL Fetch, HTTP Request and Webhook.

Every request goes through `request()`, which allows only http and https, refuses this machine and
private networks (unless FLOWFORGE_ALLOW_PRIVATE_URLS is set), checks each redirect the same way,
and stops reading a response past MAX_BYTES.
"""

import asyncio
import ipaddress
import json
import re
import socket
from collections.abc import Mapping
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from flowforge.engine.context import NodeContext
from flowforge.engine.errors import NodeError, TransientError
from flowforge.engine.registry import Outputs
from flowforge.engine.values import to_text
from flowforge.nodes.definitions import HttpRequestConfig, UrlFetchConfig, WebhookConfig
from flowforge.nodes.impl.common import implements
from flowforge.settings import settings

MAX_BYTES = 5_000_000
MAX_REDIRECTS = 5
TIMEOUT = httpx.Timeout(30.0, connect=10.0)


def user_agent() -> str:
    """Names the app and where it runs. Sites such as Wikipedia refuse clients that send only a
    bare name."""
    return f"FlowForge/0.1 (visual workflow builder; +{settings.app_url})"


# Tests swap these for a mock transport and a fake resolver.
transport: httpx.AsyncBaseTransport | None = None


async def resolve(host: str) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


@dataclass
class Fetched:
    url: str
    status: int
    content_type: str
    body: bytes

    @property
    def text(self) -> str:
        charset = "utf-8"
        for part in self.content_type.split(";")[1:]:
            key, _, value = part.strip().partition("=")
            if key.lower() == "charset" and value:
                charset = value.strip("\"'")
        try:
            return self.body.decode(charset, errors="replace")
        except LookupError:  # a charset Python does not know
            return self.body.decode("utf-8", errors="replace")

    @property
    def is_json(self) -> bool:
        media = self.content_type.split(";")[0].strip().lower()
        return media == "application/json" or media.endswith("+json")


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


async def check_url(url: str) -> None:
    """Refuses URLs a flow should not reach. Raises NodeError with a reason the user can act on."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise NodeError(f"Only http and https URLs work, not {url!r}")
    host = parts.hostname
    if not host:
        raise NodeError(f"{url!r} has no host name")
    if settings.allow_private_urls:
        return
    try:
        addresses = await resolve(host)
    except OSError:
        raise NodeError(f"Could not find {host}. Check the address.") from None
    if not addresses or not all(_is_public(a) for a in addresses):
        raise NodeError(
            f"{host} is on this computer or a private network, which flows cannot reach. "
            "Set FLOWFORGE_ALLOW_PRIVATE_URLS=true in apps/api/.env to allow it."
        )


async def request(
    method: str,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    json_body: Any = None,
    send_body: bool = False,
) -> Fetched:
    """Sends one request, following redirects only to URLs that pass the same checks."""
    sent_headers = {"User-Agent": user_agent(), **(headers or {})}
    async with httpx.AsyncClient(
        transport=transport, timeout=TIMEOUT, follow_redirects=False
    ) as client:
        for _ in range(MAX_REDIRECTS + 1):
            await check_url(url)
            try:
                async with client.stream(
                    method,
                    url,
                    headers=sent_headers,
                    **({"json": json_body} if send_body else {}),
                ) as response:
                    location = response.headers.get("location")
                    if response.is_redirect and location:
                        url = urljoin(url, location)
                        # A 303, or a 301/302 after a POST, continues as a GET without a body.
                        if response.status_code == 303 or method not in ("GET", "HEAD"):
                            method, send_body = "GET", False
                        continue
                    body = await _read_limited(response)
                    return Fetched(
                        str(response.url),
                        response.status_code,
                        response.headers.get("content-type", ""),
                        body,
                    )
            except httpx.TimeoutException:
                raise TransientError(f"{urlsplit(url).hostname} did not answer in time") from None
            except httpx.TransportError as e:
                raise TransientError(f"Could not reach {urlsplit(url).hostname}: {e}") from None
    raise NodeError(f"Too many redirects (more than {MAX_REDIRECTS})")


async def _read_limited(response: httpx.Response) -> bytes:
    chunks: list[bytes] = []
    size = 0
    async for chunk in response.aiter_bytes():
        size += len(chunk)
        if size > MAX_BYTES:
            raise NodeError(f"The response is larger than {MAX_BYTES // 1_000_000} MB")
        chunks.append(chunk)
    return b"".join(chunks)


def _raise_for_status(fetched: Fetched, what: str) -> None:
    """Rate limits and server errors are retried; other errors fail at once."""
    status = fetched.status
    if status < 400:
        return
    detail = fetched.text.strip().replace("\n", " ")[:200]
    message = f"{what} returned {status}" + (f": {detail}" if detail else "")
    if status in (408, 429) or status >= 500:
        raise TransientError(message)
    raise NodeError(message)


# Text inside these never reaches the output: code, styling and page furniture.
SKIPPED_TAGS = {"script", "style", "noscript", "template", "svg", "head", "nav", "footer", "aside"}
BLOCK_TAGS = {
    "p", "div", "section", "article", "main", "header", "br", "hr", "li", "ul", "ol", "table",
    "tr", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "figcaption", "dd", "dt",
}  # fmt: skip


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title = ""
        self._skipping = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self._in_title = True
        elif tag == "body":
            self._skipping = 0  # in case the page never closed its <head>
        elif tag in SKIPPED_TAGS:
            self._skipping += 1
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")
        if tag == "li" and not self._skipping:
            self.parts.append("- ")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
        elif tag in SKIPPED_TAGS:
            self._skipping = max(0, self._skipping - 1)
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        elif not self._skipping:
            # Line breaks in the source are spaces on the page; only block tags start a line.
            self.parts.append(re.sub(r"\s+", " ", data))


def html_to_text(html: str) -> str:
    """The readable text of a page: one block per line, without scripts, styles or menus."""
    parser = _TextExtractor()
    parser.feed(html)
    parser.close()
    lines = (" ".join(line.split()) for line in "".join(parser.parts).splitlines())
    body = "\n".join(line for line in lines if line)
    title = " ".join(parser.title.split())
    return f"# {title}\n\n{body}" if title and not body.startswith(title) else body


@implements("url_fetch", UrlFetchConfig)
async def url_fetch(ctx: NodeContext, inputs: Mapping[str, Any], cfg: UrlFetchConfig) -> Outputs:
    url = to_text(inputs.get("url") or cfg.url).strip()
    if not url:
        raise NodeError("Enter a URL in the settings or connect one to the URL input")
    fetched = await request("GET", url)
    _raise_for_status(fetched, urlsplit(url).hostname or url)
    media = fetched.content_type.split(";")[0].strip().lower()
    if media in ("text/html", "application/xhtml+xml") or (
        not media and fetched.text.lstrip()[:15].lower().startswith(("<!doctype", "<html"))
    ):
        return {"text": html_to_text(fetched.text)}
    if media.startswith("text/") or fetched.is_json or not media:
        return {"text": fetched.text}
    raise NodeError(f"{url} is {media}, not a web page or text")


@implements("http_request", HttpRequestConfig)
async def http_request(
    ctx: NodeContext, inputs: Mapping[str, Any], cfg: HttpRequestConfig
) -> Outputs:
    if not cfg.url.strip():
        raise NodeError("Enter the URL to call in the settings")
    has_body = "body" in inputs and cfg.method != "GET"
    if "body" in inputs and cfg.method == "GET":
        await ctx.log("GET requests have no body, so the connected body was not sent", "warning")
    fetched = await request(
        cfg.method,
        cfg.url.strip(),
        headers=cfg.headers,
        json_body=inputs.get("body"),
        send_body=has_body,
    )
    # A 4xx is an answer, not a crash: it reaches the status output so a flow can branch on it.
    if fetched.status in (408, 429) or fetched.status >= 500:
        _raise_for_status(fetched, cfg.url)
    if fetched.status >= 400:
        await ctx.log(f"The server answered {fetched.status}", "warning")
    body: Any = fetched.text
    if fetched.is_json and body.strip():
        try:
            body = json.loads(body)
        except ValueError:
            await ctx.log("The response said JSON but did not parse, so it is passed as text")
    return {"body": body, "status": fetched.status}


@implements("webhook", WebhookConfig)
async def webhook(ctx: NodeContext, inputs: Mapping[str, Any], cfg: WebhookConfig) -> Outputs:
    if not cfg.url.strip():
        raise NodeError("Enter the webhook URL in the settings")
    fetched = await request("POST", cfg.url.strip(), json_body=inputs["payload"], send_body=True)
    _raise_for_status(fetched, "The webhook")
    await ctx.log(f"Delivered ({fetched.status})")
    return {}
