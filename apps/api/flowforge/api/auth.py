"""Sign-in with GitHub (OAuth web flow) and who is signed in."""

from collections.abc import Callable
from typing import Annotated
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from flowforge.auth import (
    LOCAL_USER,
    SESSION_COOKIE,
    SESSION_DAYS,
    STATE_COOKIE,
    CurrentViewer,
    auth_mode,
    new_state,
    session_value,
)
from flowforge.db.models import UserRow
from flowforge.db.session import get_session
from flowforge.schemas import Me, User
from flowforge.settings import settings

router = APIRouter(prefix="/auth", tags=["auth"])
Session = Annotated[AsyncSession, Depends(get_session)]

AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
TOKEN_URL = "https://github.com/login/oauth/access_token"  # noqa: S105 - a URL, not a secret
USER_URL = "https://api.github.com/user"

# Swapped in tests for a client that answers like GitHub.
github_client: Callable[[], httpx.AsyncClient] = lambda: httpx.AsyncClient(timeout=10)  # noqa: E731


def _secure() -> bool:
    return settings.app_url.startswith("https://")


def _callback_url() -> str:
    return settings.app_url.rstrip("/") + "/api/auth/github/callback"


@router.get("/me")
async def me(viewer: CurrentViewer, session: Session) -> Me:
    if viewer.mode == "local":
        return Me(mode="local", user=User(id=LOCAL_USER, login="you", name="You", avatar_url=""))
    row = await session.get(UserRow, viewer.user_id) if viewer.user_id else None
    user = None if row is None else User.model_validate(row, from_attributes=True)
    return Me(mode="github", user=user)


@router.get("/github/login")
async def login() -> RedirectResponse:
    if auth_mode() != "github":
        raise HTTPException(404, "Sign-in is not set up. Add GITHUB_CLIENT_ID and SECRET.")
    state = new_state()
    query = urlencode(
        {
            "client_id": settings.github_client_id,
            "redirect_uri": _callback_url(),
            "scope": "read:user",
            "state": state,
        }
    )
    response = RedirectResponse(f"{AUTHORIZE_URL}?{query}")
    # The state comes back in the callback; matching it proves the sign-in started here.
    response.set_cookie(
        STATE_COOKIE, state, max_age=600, httponly=True, samesite="lax", secure=_secure()
    )
    return response


@router.get("/github/callback")
async def callback(
    request: Request, session: Session, code: str = "", state: str = ""
) -> RedirectResponse:
    expected = request.cookies.get(STATE_COOKIE)
    if auth_mode() != "github" or not code or not expected or state != expected:
        raise HTTPException(400, "Sign-in failed. Try again from the start.")
    async with github_client() as client:
        token_response = await client.post(
            TOKEN_URL,
            headers={"Accept": "application/json"},
            data={
                "client_id": settings.github_client_id,
                "client_secret": settings.github_client_secret.get_secret_value(),
                "code": code,
                "redirect_uri": _callback_url(),
            },
        )
        token = token_response.json().get("access_token")
        if not token:
            raise HTTPException(400, "GitHub did not accept the sign-in. Try again.")
        profile = (
            await client.get(
                USER_URL,
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            )
        ).json()
    row = await session.scalar(select(UserRow).where(UserRow.github_id == profile["id"]))
    if row is None:
        row = UserRow(github_id=profile["id"])
        session.add(row)
    row.login = profile.get("login", "")
    row.name = profile.get("name") or ""
    row.avatar_url = profile.get("avatar_url") or ""
    await session.commit()
    response = RedirectResponse(settings.app_url.rstrip("/") + "/flows")
    response.delete_cookie(STATE_COOKIE)
    response.set_cookie(
        SESSION_COOKIE,
        session_value(row.id),
        max_age=SESSION_DAYS * 86_400,
        httponly=True,
        samesite="lax",
        secure=_secure(),
    )
    return response


@router.post("/sign-out")
async def sign_out() -> RedirectResponse:
    response = RedirectResponse(settings.app_url.rstrip("/") + "/", status_code=303)
    response.delete_cookie(SESSION_COOKIE)
    return response
