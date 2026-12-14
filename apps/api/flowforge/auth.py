"""Who is asking, and what they may do with a flow.

Two modes. Local mode (the default, with no GitHub app configured) has one user and no sign-in,
which is how the project runs on a laptop. GitHub mode signs people in with OAuth; the API then
keeps a signed, httpOnly session cookie. The web app reaches the API through its own /api proxy,
so the cookie is first-party and works for both.

Examples (flows seeded from the templates) are readable by anyone, signed in or not, and editable
by no one: the "guest demo" for visitors is opening an example and previewing it.
"""

import base64
import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Request

from flowforge.db.models import FlowRow
from flowforge.settings import Settings, settings

LOCAL_USER = "local"
SESSION_COOKIE = "ff_session"
STATE_COOKIE = "ff_oauth_state"
SESSION_DAYS = 30

Mode = Literal["local", "github"]


def auth_mode(config: Settings = settings) -> Mode:
    configured = config.github_client_id and config.github_client_secret.get_secret_value()
    return "github" if configured else "local"


def _key(config: Settings = settings) -> bytes:
    secret = config.session_secret.get_secret_value()
    if not secret:
        secret = "flowforge-session:" + config.github_client_secret.get_secret_value()
    return hashlib.sha256(secret.encode()).digest()


def _sign(text: str) -> str:
    digest = hmac.new(_key(), text.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def session_value(user_id: str, days: int = SESSION_DAYS) -> str:
    expires = int(time.time()) + days * 86_400
    body = f"{user_id}.{expires}"
    return f"{body}.{_sign(body)}"


def user_from_session(value: str | None) -> str | None:
    """The user id in a session cookie, or None if it is missing, forged or expired."""
    if not value or value.count(".") != 2:
        return None
    user_id, expires, signature = value.split(".")
    if not hmac.compare_digest(signature, _sign(f"{user_id}.{expires}")):
        return None
    if not expires.isdigit() or int(expires) < time.time():
        return None
    return user_id


def new_state() -> str:
    return secrets.token_urlsafe(24)


@dataclass(frozen=True)
class Viewer:
    mode: Mode
    user_id: str | None

    def owns(self, flow: FlowRow) -> bool:
        if self.user_id is None or flow.example:
            return False
        if self.mode == "local":
            # Flows from before accounts have no owner; on a laptop they are yours.
            return flow.owner_id in (None, LOCAL_USER)
        return flow.owner_id == self.user_id

    def can_read(self, flow: FlowRow) -> bool:
        return flow.example or self.owns(flow)

    def require_user(self) -> str:
        if self.user_id is None:
            raise HTTPException(401, "Sign in to do this")
        return self.user_id


def current_viewer(request: Request) -> Viewer:
    mode = auth_mode()
    if mode == "local":
        return Viewer("local", LOCAL_USER)
    return Viewer("github", user_from_session(request.cookies.get(SESSION_COOKIE)))


CurrentViewer = Annotated[Viewer, Depends(current_viewer)]


def readable(viewer: Viewer, flow: FlowRow | None) -> FlowRow:
    """The flow, if this viewer may see it. Otherwise 404, so others' flow ids are not revealed."""
    if flow is None or not viewer.can_read(flow):
        raise HTTPException(404, "Flow not found")
    return flow


def writable(viewer: Viewer, flow: FlowRow | None) -> FlowRow:
    flow = readable(viewer, flow)
    if not viewer.owns(flow):
        if flow.example:
            raise HTTPException(403, "Examples are read-only. Make a copy to change or run it.")
        raise HTTPException(403, "Sign in to change this flow")
    return flow
