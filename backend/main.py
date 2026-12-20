"""Enev Group Rooming List API.

Trips, bookings and passengers come from Enev Group Management (read-only,
see management_client.py). This API stores only the rooming: hotel stays,
the hotel's room quota, rooms, staff, who sleeps where, and notes.

Business rules live here, on the server; the UI only mirrors them:
  - a room never holds more people than its type allows (SGL 1, DBL 2, TWIN 2, TPL 3);
  - a person is in at most one room per stay;
  - rooms of a type never go above the hotel's quota;
  - only passengers of the trip's active bookings can be placed; someone whose
    booking was cancelled later stays in the room marked "left the trip",
    never silently dropped.
"""
import logging
import os
import threading
from contextlib import asynccontextmanager
from datetime import date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, model_validator

import exports
import management_client as management
from auth import (
    clear_failed_logins,
    create_access_token,
    guide_token_hash,
    login_retry_after,
    new_guide_token,
    record_failed_login,
    verify_access_token,
    verify_main_password,
)
from backup_db import make_backup
from database import CAPACITY, NOW_TEXT, ROOM_TYPES, close_pool, create_tables, get_connection, lock_writes

BACKUP_EVERY_SECONDS = 24 * 60 * 60
DATE = r"^\d{4}-\d{2}-\d{2}$"


def backup_loop(folder: Path, stop: threading.Event):
    # A backup right after start, then once a day. A failed backup is
    # logged and never stops the API.
    while True:
        try:
            target = make_backup(folder)
            logging.getLogger("uvicorn.error").info("Backup written: %s", target.name)
        except Exception:
            logging.getLogger("uvicorn.error").exception("Backup failed")

        if stop.wait(BACKUP_EVERY_SECONDS):
            return


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_tables()

    # On Render ENEV_BACKUP_DIR points at the persistent disk
    stop_backups = threading.Event()
    backup_folder = os.environ.get("ENEV_BACKUP_DIR")
    if backup_folder:
        threading.Thread(
            target=backup_loop,
            args=(Path(backup_folder), stop_backups),
            daemon=True,
            name="daily-backup",
        ).start()

    yield
    stop_backups.set()
    close_pool()


# The interactive API docs list every endpoint, so they are only switched on
# locally (start.bat sets ENEV_ENABLE_DOCS=1), never on the public server.
DOCS_ENABLED = os.environ.get("ENEV_ENABLE_DOCS") == "1"

app = FastAPI(
    title="Enev Group Rooming List API",
    lifespan=lifespan,
    docs_url="/docs" if DOCS_ENABLED else None,
    redoc_url="/redoc" if DOCS_ENABLED else None,
    openapi_url="/openapi.json" if DOCS_ENABLED else None,
)

PUBLIC_PATHS = {"/auth/login", "/", "/health"}
if DOCS_ENABLED:
    PUBLIC_PATHS |= {"/docs", "/openapi.json", "/redoc"}


@app.middleware("http")
async def protect_api(request, call_next):
    # /guide/… checks the guide's own link instead of the office login
    if request.method == "OPTIONS" or request.url.path in PUBLIC_PATHS or request.url.path.startswith("/guide/"):
        return await call_next(request)

    scheme, separator, token = request.headers.get("Authorization", "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not token or not verify_access_token(token):
        return JSONResponse(status_code=401, content={"detail": "Authentication required"})

    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    # On Render (which sets RENDER) only the app's own address may call the API
    allow_origins=[o for o in (
        None if os.environ.get("RENDER") else "http://localhost:5174",
        os.environ.get("ENEV_FRONTEND_URL", "").rstrip("/"),
    ) if o],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Guide-Token"],
    # Content-Disposition: the page reads the Excel file's name from it
    expose_headers=["Retry-After", "Content-Disposition"],
)


@app.exception_handler(management.ManagementUnavailable)
def management_unavailable(_request, error):
    return JSONResponse(status_code=502, content={"detail": str(error)})


@app.exception_handler(management.TripNotFound)
def trip_not_found(_request, _error):
    return JSONResponse(status_code=404, content={"detail": "Trip not found"})


def require_login(authorization: str | None = Header(default=None)):
    scheme, separator, token = (authorization or "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not verify_access_token(token):
        raise HTTPException(status_code=401, detail="Authentication required")
    return True


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    password: str


class StayData(BaseModel):
    hotel: str | None = Field(default=None, max_length=200)
    check_in: str | None = Field(default=None, pattern=DATE)
    check_out: str | None = Field(default=None, pattern=DATE)

    @model_validator(mode="after")
    def dates_in_order(self):
        if self.check_in and self.check_out and self.check_out < self.check_in:
            raise ValueError("check_out is before check_in")
        return self


class QuotaData(BaseModel):
    SGL: int = Field(default=0, ge=0, le=200)
    DBL: int = Field(default=0, ge=0, le=200)
    TWIN: int = Field(default=0, ge=0, le=200)
    TPL: int = Field(default=0, ge=0, le=200)


class RoomData(BaseModel):
    room_type: str = Field(pattern=r"^(SGL|DBL|TWIN|TPL)$")
    number: str | None = Field(default=None, max_length=20)
    label: str | None = Field(default=None, max_length=100)


class StaffData(BaseModel):
    role: str = Field(pattern=r"^(guide|escort|organizer|driver)$")
    name: str = Field(min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=50)


class GuestData(BaseModel):
    passenger_id: int | None = Field(default=None, gt=0)
    staff_id: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def exactly_one(self):
        if (self.passenger_id is None) == (self.staff_id is None):
            raise ValueError("give either passenger_id or staff_id")
        return self


class MoveData(BaseModel):
    room_id: int = Field(gt=0)


class NoteData(BaseModel):
    note: str | None = Field(default=None, max_length=500)
    single_supplement: bool = False


def clean(text: str | None) -> str | None:
    return (text or "").strip() or None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def trip_passengers(trip: dict) -> dict[int, dict]:
    """passenger id -> passenger (with its booking id) for the trip's active bookings."""
    return {
        p["id"]: {**p, "booking_id": b["id"]}
        for b in trip.get("bookings", [])
        for p in b.get("passengers", [])
    }


def get_stay(connection, stay_id: int) -> dict:
    stay = connection.execute("SELECT * FROM stays WHERE id = %s", (stay_id,)).fetchone()
    if stay is None:
        raise HTTPException(status_code=404, detail="Stay not found")
    return stay


def get_room(connection, room_id: int) -> dict:
    room = connection.execute("SELECT * FROM rooms WHERE id = %s", (room_id,)).fetchone()
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found")
    return room


def quota_of(connection, stay_id: int) -> dict[str, int]:
    rows = connection.execute("SELECT room_type, count FROM room_quota WHERE stay_id = %s", (stay_id,)).fetchall()
    quota = {t: 0 for t in ROOM_TYPES}
    quota.update({r["room_type"]: r["count"] for r in rows})
    return quota


def rooms_of_type(connection, stay_id: int, room_type: str, except_room: int | None = None) -> int:
    return connection.execute(
        "SELECT count(*) AS n FROM rooms WHERE stay_id = %s AND room_type = %s AND id IS DISTINCT FROM %s",
        (stay_id, room_type, except_room),
    ).fetchone()["n"]


def guests_in(connection, room_id: int, except_guest: int | None = None) -> int:
    return connection.execute(
        "SELECT count(*) AS n FROM room_guests WHERE room_id = %s AND id IS DISTINCT FROM %s",
        (room_id, except_guest),
    ).fetchone()["n"]


def check_room_has_space(connection, room: dict, except_guest: int | None = None):
    if guests_in(connection, room["id"], except_guest) >= CAPACITY[room["room_type"]]:
        raise HTTPException(status_code=400, detail=f"The {room['room_type']} room is full")


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/")
def home():
    return {"message": "Enev Group Rooming List API"}


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/trips")
def get_trips():
    """Trips from Management, with how many hotel stays each has here."""
    management.forget_trips()      # back at the trip list: fresh trips from now on
    trips = management.fetch_trips()
    with get_connection() as connection:
        counts = {
            r["trip_id"]: r["n"]
            for r in connection.execute("SELECT trip_id, count(*) AS n FROM stays GROUP BY trip_id").fetchall()
        }
    for trip in trips:
        trip["stays"] = counts.get(trip["id"], 0)
    return trips


@app.get("/trips/{trip_id}")
def get_trip(trip_id: int):
    """The trip from Management plus its stays, staff and notes from here."""
    trip = management.fetch_trip(trip_id)
    with get_connection() as connection:
        trip["stays_list"] = connection.execute(
            "SELECT * FROM stays WHERE trip_id = %s ORDER BY position, id", (trip_id,)
        ).fetchall()
        trip["staff"] = connection.execute(
            "SELECT * FROM staff WHERE trip_id = %s ORDER BY id", (trip_id,)
        ).fetchall()
        trip["notes"] = connection.execute(
            "SELECT passenger_id, note, single_supplement FROM guest_notes WHERE trip_id = %s ORDER BY passenger_id",
            (trip_id,),
        ).fetchall()
    return trip


# ---- Stays ----

@app.post("/trips/{trip_id}/stays", status_code=201)
def create_stay(trip_id: int, data: StayData):
    trip = management.fetch_trip(trip_id)     # 404 when Management has no such trip
    hotel = clean(data.hotel) or clean(trip.get("hotel"))
    if not hotel:
        raise HTTPException(status_code=400, detail="Hotel name is required")
    check_in = data.check_in or trip.get("departure_date")
    check_out = data.check_out or trip.get("return_date")

    with get_connection() as connection:
        position = connection.execute(
            "SELECT COALESCE(MAX(position), 0) + 1 AS p FROM stays WHERE trip_id = %s", (trip_id,)
        ).fetchone()["p"]
        return connection.execute(
            """
            INSERT INTO stays (trip_id, hotel, check_in, check_out, position)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *
            """,
            (trip_id, hotel, check_in, check_out, position),
        ).fetchone()


@app.put("/stays/{stay_id}")
def update_stay(stay_id: int, data: StayData):
    hotel = clean(data.hotel)
    if not hotel:
        raise HTTPException(status_code=400, detail="Hotel name is required")
    with get_connection() as connection:
        get_stay(connection, stay_id)
        return connection.execute(
            "UPDATE stays SET hotel = %s, check_in = %s, check_out = %s WHERE id = %s RETURNING *",
            (hotel, data.check_in, data.check_out, stay_id),
        ).fetchone()


@app.delete("/stays/{stay_id}")
def delete_stay(stay_id: int):
    """Removes the stay with its quota, rooms and placements (only rooming data)."""
    with get_connection() as connection:
        get_stay(connection, stay_id)
        connection.execute("DELETE FROM stays WHERE id = %s", (stay_id,))
    return {"deleted": stay_id}


@app.put("/stays/{stay_id}/quota")
def set_quota(stay_id: int, data: QuotaData, rooms: str | None = None):
    """Save how many rooms of each type the hotel gave. With ?rooms=follow
    (the simple page) the rooms follow the quota: missing ones are made empty,
    extra empty ones are removed; rooms with people are never removed."""
    quota = data.model_dump()
    follow = rooms == "follow"
    with get_connection() as connection:
        lock_writes(connection)
        get_stay(connection, stay_id)
        for room_type, count in quota.items():
            existing = rooms_of_type(connection, stay_id, room_type)
            if follow and existing > count:
                connection.execute(
                    """
                    DELETE FROM rooms WHERE id IN (
                        SELECT r.id FROM rooms r
                        WHERE r.stay_id = %s AND r.room_type = %s
                          AND NOT EXISTS (SELECT 1 FROM room_guests g WHERE g.room_id = r.id)
                        ORDER BY r.id DESC LIMIT %s)
                    """,
                    (stay_id, room_type, existing - count),
                )
                existing = rooms_of_type(connection, stay_id, room_type)
            if follow and existing < count:
                for _ in range(count - existing):
                    connection.execute("INSERT INTO rooms (stay_id, room_type) VALUES (%s, %s)", (stay_id, room_type))
                existing = count
            if existing > count:
                raise HTTPException(
                    status_code=400,
                    detail=f"There are already {existing} {room_type} rooms; remove some before lowering the quota",
                )
            connection.execute(
                """
                INSERT INTO room_quota (stay_id, room_type, count) VALUES (%s, %s, %s)
                ON CONFLICT (stay_id, room_type) DO UPDATE SET count = EXCLUDED.count
                """,
                (stay_id, room_type, count),
            )
    return quota


@app.get("/stays/{stay_id}")
def get_stay_rooming(stay_id: int):
    """The whole rooming of a stay: quota, rooms with their guests, who is
    still without a room, and who left the trip but still has a bed."""
    return load_rooming(stay_id)[0]


@app.get("/stays/{stay_id}/lists/{kind}")
def get_list(stay_id: int, kind: str):
    """One printed list (hotel, checkin or guide) as a table, for the print page."""
    return build_list(stay_id, kind)


@app.get("/stays/{stay_id}/lists/{kind}/excel")
def get_list_excel(stay_id: int, kind: str):
    """The same list as an Excel file."""
    sheet = build_list(stay_id, kind)
    return Response(
        exports.to_excel(sheet),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="rooming_{kind}_{stay_id}.xlsx"'},
    )


def build_list(stay_id: int, kind: str) -> dict:
    if kind not in exports.KINDS:
        raise HTTPException(status_code=404, detail="Unknown list")
    rooming, trip = load_rooming(stay_id)
    phones = {b["id"]: b.get("phone") or "" for b in trip.get("bookings", [])}
    return exports.build(rooming, phones, kind)


def load_rooming(stay_id: int) -> tuple[dict, dict]:
    with get_connection() as connection:
        stay = get_stay(connection, stay_id)
        quota = quota_of(connection, stay_id)
        rooms = connection.execute(
            "SELECT * FROM rooms WHERE stay_id = %s ORDER BY id", (stay_id,)
        ).fetchall()
        guests = connection.execute(
            "SELECT * FROM room_guests WHERE stay_id = %s ORDER BY id", (stay_id,)
        ).fetchall()
        staff = {
            s["id"]: s
            for s in connection.execute("SELECT * FROM staff WHERE trip_id = %s ORDER BY id", (stay["trip_id"],)).fetchall()
        }
        notes = {
            n["passenger_id"]: n
            for n in connection.execute("SELECT * FROM guest_notes WHERE trip_id = %s", (stay["trip_id"],)).fetchall()
        }

    trip = management.fetch_trip(stay["trip_id"])
    passengers = trip_passengers(trip)

    def describe(g):
        if g["staff_id"] is not None:
            s = staff[g["staff_id"]]
            return {"guest_id": g["id"], "kind": "staff", "staff_id": s["id"], "name": s["name"], "role": s["role"],
                    "phone": s["phone"], "checked_in_at": g["checked_in_at"]}
        p = passengers.get(g["passenger_id"])
        note = notes.get(g["passenger_id"], {})
        return {
            "guest_id": g["id"],
            "kind": "passenger",
            "passenger_id": g["passenger_id"],
            "booking_id": p["booking_id"] if p else None,
            "name": p["full_name"] if p else None,
            "latin_name": p["latin_name"] if p else None,
            "gender": p["gender"] if p else None,
            "left_trip": p is None,
            "note": note.get("note"),
            "single_supplement": note.get("single_supplement", False),
            "checked_in_at": g["checked_in_at"],
        }

    room_list = []
    for room in rooms:
        in_room = [describe(g) for g in guests if g["room_id"] == room["id"]]
        room_list.append({**room, "capacity": CAPACITY[room["room_type"]], "guests": in_room})

    placed_passengers = {g["passenger_id"] for g in guests if g["passenger_id"] is not None}
    placed_staff = {g["staff_id"] for g in guests if g["staff_id"] is not None}
    unassigned = [
        {"kind": "passenger", "passenger_id": pid, "booking_id": p["booking_id"], "name": p["full_name"],
         "latin_name": p["latin_name"], "gender": p["gender"], "note": notes.get(pid, {}).get("note"),
         "single_supplement": notes.get(pid, {}).get("single_supplement", False)}
        for pid, p in passengers.items() if pid not in placed_passengers
    ] + [
        {"kind": "staff", "staff_id": sid, "name": s["name"], "role": s["role"], "phone": s["phone"]}
        for sid, s in staff.items() if sid not in placed_staff
    ]

    return {
        "stay": stay,
        "trip": {k: trip.get(k) for k in ("id", "destination", "departure_date", "return_date", "hotel")},
        "quota": quota,
        "rooms": room_list,
        "unassigned": unassigned,
        "left_trip": [g for r in room_list for g in r["guests"] if g.get("left_trip")],
    }, trip


# ---- Auto-assign ----

class AutoAssignData(BaseModel):
    apply: bool = False


def plan_rooming(connection, stay: dict, trip: dict) -> dict:
    """Suggest rooms for everyone still without one. Uses empty rooms first,
    then new rooms within the quota; never touches people already placed.
      staff                      -> SGL (else TWIN, DBL, TPL)
      paid single supplement     -> SGL
      booking of 3               -> TPL (else a pair, and the third waits:
                                    never with a stranger)
      booking of 2               -> DBL (else TWIN, TPL)
      booking of 4+              -> a TPL if the number is odd, the rest in pairs
      people travelling alone    -> a free SGL (a person alone normally
                                    has a single); when the singles run out,
                                    two of the same gender share a TWIN, then
                                    three (or two) of the same gender a TPL;
                                    the rest wait
    """
    stay_id = stay["id"]
    quota = quota_of(connection, stay_id)
    rooms = connection.execute("SELECT id, room_type FROM rooms WHERE stay_id = %s ORDER BY id", (stay_id,)).fetchall()
    guests = connection.execute("SELECT room_id, passenger_id, staff_id FROM room_guests WHERE stay_id = %s", (stay_id,)).fetchall()
    staff = connection.execute("SELECT id, name, role FROM staff WHERE trip_id = %s ORDER BY id", (stay["trip_id"],)).fetchall()
    supplements = {
        n["passenger_id"]
        for n in connection.execute(
            "SELECT passenger_id FROM guest_notes WHERE trip_id = %s AND single_supplement", (stay["trip_id"],)
        ).fetchall()
    }

    used_rooms = {g["room_id"] for g in guests}
    empty = {t: [r["id"] for r in rooms if r["room_type"] == t and r["id"] not in used_rooms] for t in ROOM_TYPES}
    new_left = {t: quota[t] - sum(1 for r in rooms if r["room_type"] == t) for t in ROOM_TYPES}
    placed_passengers = {g["passenger_id"] for g in guests if g["passenger_id"] is not None}
    placed_staff = {g["staff_id"] for g in guests if g["staff_id"] is not None}

    plan, waiting = [], []

    def take(*types):
        for t in types:
            if empty[t]:
                return {"room_id": empty[t].pop(0), "room_type": t}
            if new_left[t] > 0:
                new_left[t] -= 1
                return {"room_id": None, "room_type": t}
        return None

    def person(p):
        return {"passenger_id": p["id"], "name": p["full_name"]}

    def put(people, *types):
        room = take(*types)
        if room is None:
            return False
        plan.append({**room, "people": people})
        return True

    for s in staff:
        if s["id"] not in placed_staff and not put([{"staff_id": s["id"], "name": s["name"], "role": s["role"]}], "SGL", "TWIN", "DBL", "TPL"):
            waiting.append({"staff_id": s["id"], "name": s["name"], "reason": "no_room"})

    alone = []
    for booking in trip.get("bookings", []):
        group = [p for p in booking.get("passengers", []) if p["id"] not in placed_passengers]
        rest = []
        for p in group:
            if p["id"] in supplements:
                if not put([person(p)], "SGL"):
                    waiting.append({**person(p), "reason": "no_single_room"})
            else:
                rest.append(p)

        if len(rest) == 1:
            alone.append(rest[0])
            continue
        chunks = []
        if len(rest) == 3:
            chunks = [rest]
        elif len(rest) >= 2:
            start = 3 if len(rest) % 2 else 0
            chunks = ([rest[:3]] if start else []) + [rest[i:i + 2] for i in range(start, len(rest), 2)]
        for chunk in chunks:
            if len(chunk) == 3:
                if put([person(p) for p in chunk], "TPL"):
                    continue
                if put([person(p) for p in chunk[:2]], "DBL", "TWIN"):
                    waiting.append({**person(chunk[2]), "reason": "no_room"})
                    continue
            elif put([person(p) for p in chunk], "DBL", "TWIN", "TPL"):
                continue
            waiting.extend({**person(p), "reason": "no_room"} for p in chunk)

    # People travelling alone: share only with someone of the same gender
    def share(size, room_type):
        for gender in ("f", "m"):
            same = [p for p in alone if p.get("gender") == gender]
            while len(same) >= size or (size == 3 and len(same) == 2):
                group = same[:min(size, len(same))]
                if not put([person(p) for p in group], room_type):
                    break
                for p in group:
                    same.remove(p)
                    alone.remove(p)

    for p in list(alone):                      # a person alone normally has a single
        if put([person(p)], "SGL"):
            alone.remove(p)
    share(2, "TWIN")
    share(3, "TPL")
    waiting.extend({**person(p), "reason": "alone"} for p in alone)

    return {"rooms": plan, "waiting": waiting}


@app.post("/stays/{stay_id}/auto-assign")
def auto_assign(stay_id: int, data: AutoAssignData):
    """Suggest (apply = false) or save (apply = true) rooms for everyone still
    without one. The suggestion is worked out again when saving."""
    with get_connection() as connection:
        stay = get_stay(connection, stay_id)
    trip = management.fetch_trip(stay["trip_id"])

    with get_connection() as connection:
        if data.apply:
            lock_writes(connection)
        result = plan_rooming(connection, stay, trip)
        if data.apply:
            for room in result["rooms"]:
                if room["room_id"] is None:
                    room["room_id"] = connection.execute(
                        "INSERT INTO rooms (stay_id, room_type) VALUES (%s, %s) RETURNING id", (stay_id, room["room_type"])
                    ).fetchone()["id"]
                for p in room["people"]:
                    column, value = ("staff_id", p["staff_id"]) if "staff_id" in p else ("passenger_id", p["passenger_id"])
                    connection.execute(
                        f"INSERT INTO room_guests (room_id, stay_id, {column}) VALUES (%s, %s, %s)",
                        (room["room_id"], stay_id, value),
                    )
    return {**result, "applied": data.apply}


# ---- Rooms ----

@app.post("/stays/{stay_id}/rooms", status_code=201)
def create_room(stay_id: int, data: RoomData):
    with get_connection() as connection:
        lock_writes(connection)
        get_stay(connection, stay_id)
        allowed = quota_of(connection, stay_id)[data.room_type]
        if rooms_of_type(connection, stay_id, data.room_type) >= allowed:
            raise HTTPException(status_code=400, detail=f"The hotel gave only {allowed} {data.room_type} rooms")
        return connection.execute(
            "INSERT INTO rooms (stay_id, room_type, number, label) VALUES (%s, %s, %s, %s) RETURNING *",
            (stay_id, data.room_type, clean(data.number), clean(data.label)),
        ).fetchone()


@app.put("/rooms/{room_id}")
def update_room(room_id: int, data: RoomData):
    with get_connection() as connection:
        lock_writes(connection)
        room = get_room(connection, room_id)
        if data.room_type != room["room_type"]:
            if guests_in(connection, room_id) > CAPACITY[data.room_type]:
                raise HTTPException(status_code=400, detail=f"Too many people for a {data.room_type} room")
            allowed = quota_of(connection, room["stay_id"])[data.room_type]
            if rooms_of_type(connection, room["stay_id"], data.room_type, except_room=room_id) >= allowed:
                raise HTTPException(status_code=400, detail=f"The hotel gave only {allowed} {data.room_type} rooms")
        return connection.execute(
            "UPDATE rooms SET room_type = %s, number = %s, label = %s WHERE id = %s RETURNING *",
            (data.room_type, clean(data.number), clean(data.label), room_id),
        ).fetchone()


@app.delete("/rooms/{room_id}")
def delete_room(room_id: int):
    """The room goes; its guests go back to "without a room"."""
    with get_connection() as connection:
        get_room(connection, room_id)
        connection.execute("DELETE FROM rooms WHERE id = %s", (room_id,))
    return {"deleted": room_id}


# ---- Placing people ----

@app.post("/rooms/{room_id}/guests", status_code=201)
def add_guest(room_id: int, data: GuestData):
    with get_connection() as connection:
        room = get_room(connection, room_id)
        stay = get_stay(connection, room["stay_id"])

    if data.passenger_id is not None:
        # Only passengers of the trip's active bookings can be placed
        if data.passenger_id not in trip_passengers(management.fetch_trip(stay["trip_id"])):
            raise HTTPException(status_code=400, detail="This passenger is not on the trip (or the booking was cancelled)")

    with get_connection() as connection:
        lock_writes(connection)
        room = get_room(connection, room_id)
        if data.staff_id is not None:
            member = connection.execute("SELECT trip_id FROM staff WHERE id = %s", (data.staff_id,)).fetchone()
            if member is None or member["trip_id"] != stay["trip_id"]:
                raise HTTPException(status_code=400, detail="This staff member is not on the trip")

        column, person = ("passenger_id", data.passenger_id) if data.passenger_id is not None else ("staff_id", data.staff_id)
        already = connection.execute(
            f"SELECT r.id, r.number FROM room_guests g JOIN rooms r ON r.id = g.room_id WHERE g.stay_id = %s AND g.{column} = %s",
            (stay["id"], person),
        ).fetchone()
        if already:
            raise HTTPException(status_code=400, detail="This person already has a room in this hotel")
        check_room_has_space(connection, room)

        return connection.execute(
            f"INSERT INTO room_guests (room_id, stay_id, {column}) VALUES (%s, %s, %s) RETURNING *",
            (room_id, stay["id"], person),
        ).fetchone()


@app.put("/room-guests/{guest_id}")
def move_guest(guest_id: int, data: MoveData):
    """Move a person to another room of the same hotel stay."""
    with get_connection() as connection:
        lock_writes(connection)
        guest = connection.execute("SELECT * FROM room_guests WHERE id = %s", (guest_id,)).fetchone()
        if guest is None:
            raise HTTPException(status_code=404, detail="Placement not found")
        room = get_room(connection, data.room_id)
        if room["stay_id"] != guest["stay_id"]:
            raise HTTPException(status_code=400, detail="The room is in another hotel stay")
        if room["id"] != guest["room_id"]:
            check_room_has_space(connection, room)
        return connection.execute(
            "UPDATE room_guests SET room_id = %s WHERE id = %s RETURNING *", (room["id"], guest_id)
        ).fetchone()


class SwapData(BaseModel):
    other_guest_id: int = Field(gt=0)


@app.post("/room-guests/{guest_id}/swap")
def swap_guests(guest_id: int, data: SwapData):
    """Two people of the same hotel stay change rooms (works with full rooms)."""
    with get_connection() as connection:
        lock_writes(connection)
        found = connection.execute(
            "SELECT * FROM room_guests WHERE id IN (%s, %s)", (guest_id, data.other_guest_id)
        ).fetchall()
        guests = {g["id"]: g for g in found}
        if guest_id not in guests or data.other_guest_id not in guests or guest_id == data.other_guest_id:
            raise HTTPException(status_code=404, detail="Placement not found")
        first, second = guests[guest_id], guests[data.other_guest_id]
        if first["stay_id"] != second["stay_id"]:
            raise HTTPException(status_code=400, detail="The room is in another hotel stay")
        connection.execute("UPDATE room_guests SET room_id = %s WHERE id = %s", (second["room_id"], first["id"]))
        connection.execute("UPDATE room_guests SET room_id = %s WHERE id = %s", (first["room_id"], second["id"]))
    return {"swapped": [guest_id, data.other_guest_id]}


@app.delete("/room-guests/{guest_id}")
def remove_guest(guest_id: int):
    with get_connection() as connection:
        removed = connection.execute("DELETE FROM room_guests WHERE id = %s RETURNING id", (guest_id,)).fetchone()
    if removed is None:
        raise HTTPException(status_code=404, detail="Placement not found")
    return {"deleted": guest_id}


# ---- Staff ----

@app.post("/trips/{trip_id}/staff", status_code=201)
def add_staff(trip_id: int, data: StaffData):
    management.fetch_trip(trip_id)            # 404 when Management has no such trip
    with get_connection() as connection:
        twin = connection.execute(
            "SELECT 1 FROM staff WHERE trip_id = %s AND lower(trim(name)) = lower(%s)",
            (trip_id, data.name.strip()),
        ).fetchone()
        if twin:
            raise HTTPException(status_code=409, detail="This person is already in the staff")
        return connection.execute(
            "INSERT INTO staff (trip_id, role, name, phone) VALUES (%s, %s, %s, %s) RETURNING *",
            (trip_id, data.role, data.name.strip(), clean(data.phone)),
        ).fetchone()


@app.put("/staff/{staff_id}")
def update_staff(staff_id: int, data: StaffData):
    with get_connection() as connection:
        updated = connection.execute(
            "UPDATE staff SET role = %s, name = %s, phone = %s WHERE id = %s RETURNING *",
            (data.role, data.name.strip(), clean(data.phone), staff_id),
        ).fetchone()
    if updated is None:
        raise HTTPException(status_code=404, detail="Staff member not found")
    return updated


@app.delete("/staff/{staff_id}")
def delete_staff(staff_id: int):
    with get_connection() as connection:
        removed = connection.execute("DELETE FROM staff WHERE id = %s RETURNING id", (staff_id,)).fetchone()
    if removed is None:
        raise HTTPException(status_code=404, detail="Staff member not found")
    return {"deleted": staff_id}


# ---- Notes and the single supplement ----

@app.put("/trips/{trip_id}/notes/{passenger_id}")
def set_note(trip_id: int, passenger_id: int, data: NoteData):
    if passenger_id not in trip_passengers(management.fetch_trip(trip_id)):
        raise HTTPException(status_code=400, detail="This passenger is not on the trip (or the booking was cancelled)")
    with get_connection() as connection:
        return connection.execute(
            """
            INSERT INTO guest_notes (trip_id, passenger_id, note, single_supplement)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (trip_id, passenger_id)
            DO UPDATE SET note = EXCLUDED.note, single_supplement = EXCLUDED.single_supplement
            RETURNING passenger_id, note, single_supplement
            """,
            (trip_id, passenger_id, clean(data.note), data.single_supplement),
        ).fetchone()


# ---- The guide's link and check-in (like Bus Check) ----
# The office makes one link per hotel stay and sends it to the guide. The
# guide opens it without a password and sees only that hotel: who sleeps
# where and the booking phones, and ticks people off at check-in. Only a
# SHA-256 of the token is stored. A link stops working at the end of the
# check-out day (Sofia time), when a new link is made, or when the office
# stops it.

SOFIA = ZoneInfo("Europe/Sofia")


def stay_end(stay: dict) -> datetime | None:
    last = None
    for text in (stay.get("check_out"), stay.get("check_in")):
        try:
            last = date.fromisoformat((text or "")[:10])
            break
        except ValueError:
            continue
    return datetime.combine(last, time(23, 59, 59), SOFIA) if last else None


def link_status(connection, stay: dict) -> dict:
    link = connection.execute(
        "SELECT created_at FROM guide_links WHERE stay_id = %s AND revoked_at IS NULL ORDER BY id DESC LIMIT 1",
        (stay["id"],),
    ).fetchone()
    end = stay_end(stay)
    return {
        "active": link is not None and end is not None and end > datetime.now(SOFIA),
        "created_at": link["created_at"] if link else None,
        "expires_at": end.isoformat() if end else None,
    }


@app.get("/stays/{stay_id}/guide-link")
def get_guide_link(stay_id: int):
    with get_connection() as connection:
        return link_status(connection, get_stay(connection, stay_id))


@app.post("/stays/{stay_id}/guide-link", status_code=201)
def make_guide_link(stay_id: int):
    """A new link for the guide; the old one stops working. The token is
    shown once, here; the page puts it after "#" so it never reaches a server log."""
    with get_connection() as connection:
        stay = get_stay(connection, stay_id)
        end = stay_end(stay)
        if end is None:
            raise HTTPException(status_code=409, detail="The hotel has no dates")
        if end <= datetime.now(SOFIA):
            raise HTTPException(status_code=409, detail="The stay is over")
        connection.execute(f"UPDATE guide_links SET revoked_at = ({NOW_TEXT}) WHERE stay_id = %s AND revoked_at IS NULL", (stay_id,))
        token, token_hash = new_guide_token()
        connection.execute("INSERT INTO guide_links (stay_id, token_hash) VALUES (%s, %s)", (stay_id, token_hash))
        return {**link_status(connection, stay), "token": token}


@app.delete("/stays/{stay_id}/guide-link")
def stop_guide_link(stay_id: int):
    with get_connection() as connection:
        stay = get_stay(connection, stay_id)
        connection.execute(f"UPDATE guide_links SET revoked_at = ({NOW_TEXT}) WHERE stay_id = %s AND revoked_at IS NULL", (stay_id,))
        return link_status(connection, stay)


def require_guide(request: Request, x_guide_token: str | None = Header(default=None)) -> dict:
    """The stay of a working guide link. Wrong tokens count like wrong passwords."""
    client = client_address(request)
    wait = login_retry_after(client)
    if wait:
        raise HTTPException(status_code=429, detail="Too many failed attempts", headers={"Retry-After": str(wait)})
    stay = None
    if x_guide_token and len(x_guide_token) <= 100:
        with get_connection() as connection:
            stay = connection.execute(
                """
                SELECT s.* FROM guide_links g JOIN stays s ON s.id = g.stay_id
                WHERE g.token_hash = %s AND g.revoked_at IS NULL
                """,
                (guide_token_hash(x_guide_token),),
            ).fetchone()
        end = stay_end(stay) if stay else None
        if end is None or end <= datetime.now(SOFIA):
            stay = None
    if stay is None:
        record_failed_login(client)
        raise HTTPException(status_code=401, detail="This link is no longer active")
    return stay


class CheckInData(BaseModel):
    checked: bool


def set_check_in(stay_id: int, guest_id: int, checked: bool, by: str) -> dict:
    with get_connection() as connection:
        guest = connection.execute(
            f"""
            UPDATE room_guests
            SET checked_in_at = CASE WHEN %s THEN COALESCE(checked_in_at, ({NOW_TEXT})) END,
                checked_in_by = CASE WHEN %s THEN COALESCE(checked_in_by, %s) END
            WHERE id = %s AND stay_id = %s
            RETURNING id, checked_in_at, checked_in_by
            """,
            (checked, checked, by, guest_id, stay_id),
        ).fetchone()
    if guest is None:
        raise HTTPException(status_code=404, detail="Guest not found")
    return guest


@app.put("/room-guests/{guest_id}/check-in")
def office_check_in(guest_id: int, data: CheckInData):
    with get_connection() as connection:
        row = connection.execute("SELECT stay_id FROM room_guests WHERE id = %s", (guest_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Guest not found")
    return set_check_in(row["stay_id"], guest_id, data.checked, "office")


@app.get("/guide/stay")
def guide_stay(stay: dict = Depends(require_guide)):
    """What the guide sees: the hotel, the rooms with names, booking phones
    and check-in ticks, and who has no room yet. No EGN, no gender."""
    rooming, trip = load_rooming(stay["id"])
    phones = {b["id"]: b.get("phone") or None for b in trip.get("bookings", [])}
    names = room_names(rooming["rooms"])

    def person(g):
        return {
            "guest_id": g.get("guest_id"),
            "kind": g["kind"],
            "name": g.get("name"),
            "role": g.get("role"),
            "phone": g.get("phone") if g["kind"] == "staff" else phones.get(g.get("booking_id")),
            "note": g.get("note"),
            "left_trip": g.get("left_trip", False),
            "checked_in": bool(g.get("checked_in_at")),
        }

    return {
        "hotel": stay["hotel"],
        "check_in": stay["check_in"],
        "check_out": stay["check_out"],
        "trip": rooming["trip"].get("destination"),
        "expires_at": stay_end(stay).isoformat(),
        "rooms": [
            {"name": names[r["id"]], "room_type": r["room_type"], "number": r["number"],
             "guests": [person(g) for g in r["guests"]]}
            for r in sorted(rooming["rooms"], key=lambda r: (ROOM_TYPES.index(r["room_type"]), r["id"]))
        ],
        "without_room": [p.get("name") for p in rooming["unassigned"]],
    }


@app.put("/guide/room-guests/{guest_id}/check-in")
def guide_check_in(guest_id: int, data: CheckInData, stay: dict = Depends(require_guide)):
    return set_check_in(stay["id"], guest_id, data.checked, "guide")


def room_names(rooms: list[dict]) -> dict[int, str]:
    """"SGL 1", "DBL 2" … or "DBL №214" when the hotel's number is known (as on the page)."""
    counters: dict[str, int] = {}
    names = {}
    for room in sorted(rooms, key=lambda r: r["id"]):
        counters[room["room_type"]] = counters.get(room["room_type"], 0) + 1
        names[room["id"]] = f"{room['room_type']} №{room['number']}" if room["number"] else f"{room['room_type']} {counters[room['room_type']]}"
    return names


# ---- Login (the same shared office password as Management) ----

def client_address(http_request: Request) -> str:
    # Behind Render's proxy the real address is the last one the proxy
    # appended to X-Forwarded-For; earlier entries can be faked by the caller.
    forwarded = http_request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return http_request.client.host if http_request.client else "unknown"


def reset_login_limits():
    clear_failed_logins()


@app.post("/auth/login")
def login(request: LoginRequest, http_request: Request):
    client = client_address(http_request)
    wait = login_retry_after(client)
    if wait:
        raise HTTPException(status_code=429, detail="Too many failed attempts", headers={"Retry-After": str(wait)})

    if not verify_main_password(request.password):
        record_failed_login(client)
        raise HTTPException(status_code=401, detail="Incorrect password")

    clear_failed_logins(client)
    return {"access_token": create_access_token(), "token_type": "bearer"}


@app.get("/auth/check")
def check_login(_: bool = Depends(require_login)):
    return {"authenticated": True}
