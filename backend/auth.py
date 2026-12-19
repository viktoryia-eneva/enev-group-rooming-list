
import hashlib
import hmac
import os
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone

import jwt
from pwdlib import PasswordHash


password_hash = PasswordHash.recommended()

ALGORITHM = "HS256"
TOKEN_EXPIRE_HOURS = 8


def new_guide_token() -> tuple[str, bytes]:
    """The secret for a guide's link, and the hash that is stored."""
    token = secrets.token_urlsafe(32)
    return token, guide_token_hash(token)


def guide_token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("utf-8")).digest()


def hash_password(password: str) -> str:
    return password_hash.hash(password)


def verify_main_password(password: str) -> bool:
    saved_hash = os.environ.get("ENEV_PASSWORD_HASH")

    if not saved_hash:
        raise RuntimeError("ENEV_PASSWORD_HASH is not configured")

    try:
        return password_hash.verify(password, saved_hash)
    except Exception:
        return False


def create_access_token() -> str:
    secret_key = os.environ.get("ENEV_SECRET_KEY")

    if not secret_key:
        raise RuntimeError("ENEV_SECRET_KEY is not configured")

    now = datetime.now(timezone.utc)

    payload = {
        "sub": "owner",
        "iat": now,
        "exp": now + timedelta(hours=TOKEN_EXPIRE_HOURS),
    }

    return jwt.encode(payload, secret_key, algorithm=ALGORITHM)


def verify_access_token(token: str) -> bool:
    secret_key = os.environ.get("ENEV_SECRET_KEY")

    if not secret_key:
        raise RuntimeError("ENEV_SECRET_KEY is not configured")

    try:
        payload = jwt.decode(
            token,
            secret_key,
            algorithms=[ALGORITHM]
        )

        return hmac.compare_digest(
            str(payload.get("sub", "")),
            "owner"
        )
    except jwt.InvalidTokenError:
        return False


# ---------------------------------------------------------------------------
# Brute-force protection for the login.
# There is one shared password, so guessing it must be slow: after
# MAX_FAILED_LOGINS wrong passwords from the same address within
# LOCKOUT_SECONDS, that address is blocked until the oldest attempt expires.
# Kept in memory: a restart clears it, which is fine for a single server.
# ---------------------------------------------------------------------------

MAX_FAILED_LOGINS = 5
LOCKOUT_SECONDS = 15 * 60

_failed_logins: dict[str, list[float]] = {}
_failed_lock = threading.Lock()


def _recent(client: str, now: float) -> list[float]:
    attempts = [t for t in _failed_logins.get(client, []) if now - t < LOCKOUT_SECONDS]
    if attempts:
        _failed_logins[client] = attempts
    else:
        _failed_logins.pop(client, None)
    return attempts


def login_retry_after(client: str) -> int:
    """Seconds until this client may try again (0 = not blocked)."""
    now = time.monotonic()
    with _failed_lock:
        attempts = _recent(client, now)
        if len(attempts) < MAX_FAILED_LOGINS:
            return 0
        return max(1, int(attempts[0] + LOCKOUT_SECONDS - now) + 1)


def record_failed_login(client: str) -> None:
    now = time.monotonic()
    with _failed_lock:
        if len(_failed_logins) > 10_000:  # many addresses: drop expired ones
            for key in list(_failed_logins):
                _recent(key, now)
        _recent(client, now)
        _failed_logins.setdefault(client, []).append(now)


def clear_failed_logins(client: str | None = None) -> None:
    with _failed_lock:
        if client is None:
            _failed_logins.clear()
        else:
            _failed_logins.pop(client, None)
