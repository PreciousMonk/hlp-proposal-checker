from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from typing import Optional

from fastapi import Cookie, Depends, Header, HTTPException, status

from backend import db
from backend.config import SESSION_COOKIE_NAME, SESSION_TTL_SECONDS, get_session_secret


def hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt_bytes = salt if salt is not None else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, 200_000)
    return f"pbkdf2_sha256$200000${salt_bytes.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt_hex, digest_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt_bytes = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, iterations)
        return hmac.compare_digest(candidate, expected)
    except Exception:
        return False


def create_session_token(username: str) -> str:
    exp = int(time.time()) + SESSION_TTL_SECONDS
    payload = f"{username}|{exp}"
    sig = hmac.new(
        get_session_secret().encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{payload}|{sig}"


def verify_session_token(token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    try:
        parts = token.split("|")
        if len(parts) != 3:
            return None
        username, exp_str, sig = parts
        exp = int(exp_str)
        if exp < int(time.time()):
            return None
        payload = f"{username}|{exp_str}"
        expected_sig = hmac.new(
            get_session_secret().encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        user = db.get_admin_user(username)
        if not user:
            return None
        return username
    except Exception:
        return None


def extract_token_from_request(
    cookie_token: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: Optional[str] = Header(default=None),
) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return cookie_token


def get_current_admin_optional(
    token: Optional[str] = Depends(extract_token_from_request),
) -> Optional[dict]:
    username = verify_session_token(token)
    if not username:
        return None
    return db.get_admin_user(username)


def require_admin(
    admin: Optional[dict] = Depends(get_current_admin_optional),
) -> dict:
    if not admin:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="HLP Admin authentication required.",
        )
    return admin
