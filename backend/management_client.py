"""The only place that talks to Enev Group Management.

Management is the source of truth for trips, bookings and passengers; this
app reads them through Management's read-only door and never writes there.

Settings (environment, or backend/local-secrets.txt via start.bat):
  ENEV_MANAGEMENT_URL    e.g. https://<management-api>.onrender.com
  ENEV_ROOMING_API_KEY   the same key as ENEV_ROOMING_API_KEY in Management
"""
import json
import logging
import os
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)
# Render may need up to a minute to wake Management after a quiet spell
TIMEOUT_SECONDS = 75
DOOR = "/integrations/rooming"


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
    """One trip with its active bookings and passengers (no EGN)."""
    return _get(f"/trips/{int(trip_id)}")
