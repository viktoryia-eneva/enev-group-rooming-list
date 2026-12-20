"""The only place that talks to Enev Group Management.

Management is the source of truth for trips, bookings and passengers; this
app reads them through Management's read-only door and never writes there.

Settings (environment, or backend/local-secrets.txt via start.bat):
  ENEV_MANAGEMENT_URL    e.g. https://<management-api>.onrender.com
  ENEV_ROOMING_API_KEY   the same key as ENEV_ROOMING_API_KEY in Management
"""
import copy
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)
# Render may need up to a minute to wake Management after a quiet spell
TIMEOUT_SECONDS = 75
DOOR = "/integrations/rooming"
# One click often asks for the same trip several times (place a family of
# four, then show the stay): keep a trip this long instead of asking again.
TRIP_CACHE_SECONDS = 15
_trip_cache: dict[int, tuple[float, dict]] = {}
_trip_cache_lock = threading.Lock()


class ManagementUnavailable(Exception):
    """Management could not be reached or did not answer as expected."""


class TripNotFound(Exception):
    pass


def _get(path: str):
    base = os.environ.get("ENEV_MANAGEMENT_URL", "").rstrip("/")
    key = os.environ.get("ENEV_ROOMING_API_KEY", "")
    if not base or not key:
        raise ManagementUnavailable("The link to Enev Group Management is not set up")

    request = urllib.request.Request(f"{base}{DOOR}{path}", headers={"X-API-Key": key, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        if error.code == 404:
            raise TripNotFound() from None
        # Only the status is logged, never the answer (it holds client data)
        logger.warning("Management answered HTTP %s", error.code)
        raise ManagementUnavailable(f"Enev Group Management answered with an error ({error.code})") from None
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as error:
        logger.warning("Management not reachable: %s", type(error).__name__)
        raise ManagementUnavailable("Enev Group Management is not reachable right now") from None


def fetch_trips() -> list[dict]:
    """Upcoming and recent trips, with buses and guides."""
    return _get("/trips")


def fetch_trip(trip_id: int) -> dict:
    """One trip with its active bookings and passengers (no EGN).
    Kept for TRIP_CACHE_SECONDS; callers get their own copy to change."""
    trip_id = int(trip_id)
    now = time.monotonic()
    with _trip_cache_lock:
        kept = _trip_cache.get(trip_id)
    if kept and now - kept[0] < TRIP_CACHE_SECONDS:
        return copy.deepcopy(kept[1])
    trip = _get(f"/trips/{trip_id}")
    with _trip_cache_lock:
        for old_id in [i for i, (at, _) in _trip_cache.items() if now - at >= TRIP_CACHE_SECONDS]:
            del _trip_cache[old_id]
        _trip_cache[trip_id] = (now, trip)
    return copy.deepcopy(trip)


def forget_trips():
    """Ask Management again next time (e.g. after the office presses refresh)."""
    with _trip_cache_lock:
        _trip_cache.clear()
