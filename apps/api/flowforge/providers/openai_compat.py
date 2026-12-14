"""Providers that speak the OpenAI chat completions API. Groq and Gemini both offer it, and so do
most local and self-hosted servers, so one class covers all of them."""

import json
import re
from collections.abc import AsyncIterator, Sequence
from typing import Any

import httpx

from flowforge.engine.errors import NodeError, TransientError
from flowforge.providers.base import Chunk, GenerationParams, Message, Usage

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"

# Named in the error when a model is not found. The node's default model is an Ollama one, so this
# is the first error most people see after switching the provider.
SUGGESTED_MODELS = {"groq": "openai/gpt-oss-20b", "gemini": "gemini-2.5-flash"}

# Rate limits, conflicts and server errors usually pass, so the engine retries them.
RETRYABLE_STATUSES = {408, 409, 429}

TIMEOUT = httpx.Timeout(60.0, connect=10.0)


class OpenAICompatibleProvider:
    def __init__(
        self,
        name: str,
        base_url: str,
        api_key: str = "",
        *,
        client: httpx.AsyncClient | None = None,
    ):
        self.name = name
        self._base_url = base_url.rstrip("/")
        self._url = self._base_url + "/chat/completions"
        # Local servers often need no key, so the header is only sent when there is one.
        self._headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._client = client

    async def stream(
        self, messages: Sequence[Message], model: str, params: GenerationParams
    ) -> AsyncIterator[Chunk]:
        body: dict[str, Any] = {
            "model": model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
            "temperature": params.temperature,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if params.max_tokens is not None:
            body["max_tokens"] = params.max_tokens
        if params.json_mode:
            body["response_format"] = {"type": "json_object"}

        client = self._client or httpx.AsyncClient(timeout=TIMEOUT)
        try:
            async with client.stream(
                "POST", self._url, json=body, headers=self._headers
            ) as response:
                if response.status_code >= 400:
                    await response.aread()
                    raise self._status_error(response, model)
                usage: Usage | None = None
                ended = False
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        ended = True
                        break
                    event = json.loads(data)
                    if "error" in event:
                        raise TransientError(f"{self.name}: {error_message(event)}")
                    for choice in event.get("choices") or []:
                        ended = ended or bool(choice.get("finish_reason"))
                        delta = choice.get("delta") or {}
                        if text := delta.get("content"):
                            yield Chunk(text=text)
                        # Groq calls it reasoning; DeepSeek-style servers reasoning_content.
                        if thought := delta.get("reasoning") or delta.get("reasoning_content"):
                            yield Chunk(reasoning=thought)
                    # Groq sends usage once at the end; Gemini sends a running total on each chunk.
                    raw = event.get("usage") or (event.get("x_groq") or {}).get("usage")
                    if raw:
                        usage = Usage(raw.get("prompt_tokens", 0), raw.get("completion_tokens", 0))
                # Gemini sometimes closes the connection partway through a reply, with neither a
                # finish reason nor [DONE]. Passing on half a reply as finished would be worse
                # than trying again.
                if not ended:
                    raise TransientError(f"{self.name} stopped sending the reply partway")
                if usage is not None:
                    yield Chunk(usage=usage)
        except httpx.TimeoutException:
            raise TransientError(f"{self.name} did not answer in time") from None
        except httpx.TransportError as e:
            raise TransientError(f"Could not reach {self.name}: {e}") from None
        finally:
            if self._client is None:
                await client.aclose()

    async def list_models(self) -> list[str]:
        """Every model id the provider offers this key. Gemini prefixes its ids with models/."""
        client = self._client or httpx.AsyncClient(timeout=TIMEOUT)
        try:
            response = await client.get(self._base_url + "/models", headers=self._headers)
            response.raise_for_status()
            data = response.json().get("data") or []
            return [str(m["id"]).removeprefix("models/") for m in data if "id" in m]
        finally:
            if self._client is None:
                await client.aclose()

    def _status_error(self, response: httpx.Response, model: str) -> Exception:
        status = response.status_code
        detail = error_message(_json_or_none(response)) or response.text[:200]
        if status in (401, 403):
            return NodeError(
                f"{self.name} rejected the API key ({status}). Check it in apps/api/.env"
            )
        if status == 404:
            suggestion = SUGGESTED_MODELS.get(self.name)
            hint = f" Try {suggestion}." if suggestion else ""
            return NodeError(f"{self.name} has no model called {model!r}.{hint}")
        message = f"{self.name} returned {status}: {detail}"
        if status in RETRYABLE_STATUSES or status >= 500:
            return TransientError(message, retry_after(response, detail))
        return NodeError(message)


def retry_after(response: httpx.Response, detail: str) -> float | None:
    """Seconds to wait, from the Retry-After header or a message such as Groq's
    "Please try again in 1.5s" (or "in 2m3.4s")."""
    header = response.headers.get("retry-after", "")
    try:
        return float(header)
    except ValueError:
        pass
    found = re.search(r"try again in (?:(\d+)m)?([\d.]+)(ms|s)", detail)
    if not found:
        return None
    minutes, amount, unit = found.groups()
    seconds = float(amount) / (1000 if unit == "ms" else 1)
    return seconds + 60 * int(minutes or 0)


def _json_or_none(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


def error_message(body: Any) -> str:
    """Finds the message in an error body. Gemini wraps its error object in a list."""
    if isinstance(body, list) and body:
        body = body[0]
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict):
            return str(error.get("message", ""))
        if isinstance(error, str):
            return error
    return ""
