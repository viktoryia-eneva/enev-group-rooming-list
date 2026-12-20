"""The three printed lists of a hotel stay, built from the same rooming the
list view shows. Each list is one table (`sheet`); the print page and the
Excel file both come from it, so they can never differ.

  hotel    for the hotel: rooms by type, Latin names, remarks, totals.
           No phones, no gender, no EGN, no single-supplement money talk.
  checkin  the hotel list with a column for the room numbers at check-in.
  guide    for the guide (Bulgarian): staff first, then every room with the
           names in Cyrillic and the client's phone.
People whose booking was cancelled ("left the trip") are never on a list.
"""
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

from database import ROOM_TYPES
from transliterate import to_latin

KINDS = ("hotel", "checkin", "guide")
ROLE_EN = {"guide": "Tour guide", "escort": "Tour escort", "organizer": "Organizer", "driver": "Driver"}
ROLE_BG = {"guide": "Екскурзовод", "escort": "Придружител", "organizer": "Организатор", "driver": "Шофьор"}


def latin(person: dict) -> str:
    return (person.get("latin_name") or "").strip() or to_latin(person.get("name") or "")


def _room_label(room: dict) -> str:
    return f"{room['room_type']} {room['number']}" if room.get("number") else room["room_type"]


def _occupied(rooming: dict) -> list[dict]:
    """Rooms with at least one person still on the trip, staff rooms first
    inside each type, in SGL, DBL, TWIN, TPL order."""
    rooms = []
    for room in rooming["rooms"]:
        people = [g for g in room["guests"] if not g.get("left_trip")]
        if people:
            rooms.append({**room, "guests": people})
    order = {t: i for i, t in enumerate(ROOM_TYPES)}
    return sorted(rooms, key=lambda r: (order[r["room_type"]], r["id"]))


def build(rooming: dict, phones: dict[int, str], kind: str) -> dict:
    """The sheet: title lines, column names, rows and totals.
    `phones` maps booking id -> the client's phone (only used for "guide")."""
    if kind not in KINDS:
        raise ValueError(kind)
    stay, trip = rooming["stay"], rooming["trip"]
    rooms = _occupied(rooming)
    totals = {t: sum(1 for r in rooms if r["room_type"] == t) for t in ROOM_TYPES}
    people = sum(len(r["guests"]) for r in rooms)
    waiting = sum(1 for p in rooming["unassigned"])

    rows = []
    if kind == "guide":
        columns = ["№", "Стая", "Име", "Телефон", "Бележка"]
        staff_rooms = {g["staff_id"]: _room_label(r) for r in rooms for g in r["guests"] if g["kind"] == "staff"}
        staff = [g for r in rooms for g in r["guests"] if g["kind"] == "staff"] + \
                [p for p in rooming["unassigned"] if p["kind"] == "staff"]
        for member in staff:
            rows.append({"cells": ["", staff_rooms.get(member["staff_id"], "—"), member["name"],
                                   member.get("phone") or "", ROLE_BG[member["role"]]],
                         "group": "staff", "first": member is staff[0]})
        number = 0
        for room in rooms:
            number += 1
            guests = [g for g in room["guests"] if g["kind"] == "passenger"]
            for i, g in enumerate(guests):
                rows.append({"cells": [number if i == 0 else "", _room_label(room) if i == 0 else "",
                                       g["name"], phones.get(g.get("booking_id"), "") if g.get("booking_id") else "",
                                       g.get("note") or ""],
                             "group": "room", "first": i == 0})
            if not guests:
                number -= 1
        title = f"Настаняване – {stay['hotel']}"
        summary = f"{people} души в {len(rooms)} стаи" + (f" · {waiting} без стая" if waiting else "")
    else:
        columns = ["No.", "Room", "Guest name", "Remarks"] + (["Room No."] if kind == "checkin" else [])
        for number, room in enumerate(rooms, start=1):
            for i, g in enumerate(room["guests"]):
                remark = ROLE_EN[g["role"]] if g["kind"] == "staff" else (g.get("note") or "")
                cells = [number if i == 0 else "", room["room_type"] if i == 0 else "", latin(g), remark]
                if kind == "checkin":
                    cells.append((room.get("number") or "") if i == 0 else "")
                rows.append({"cells": cells, "group": "room", "first": i == 0})
        title = f"Rooming list – {stay['hotel']}"
        summary = f"{people} guests · " + ", ".join(f"{n} {t}" for t, n in totals.items() if n) + \
                  f" · {len(rooms)} rooms"

    return {
        "kind": kind,
        "title": title,
        # The hotel cannot read Cyrillic: its lists get the group name in Latin letters
        "group": (trip.get("destination") or "") if kind == "guide" else to_latin(trip.get("destination") or ""),
        "hotel": stay["hotel"],
        "check_in": stay.get("check_in"),
        "check_out": stay.get("check_out"),
        "summary": summary,
        "columns": columns,
        "rows": rows,
        "totals": totals,
        "people": people,
        "waiting": waiting,
    }


def _date(iso: str | None) -> str:
    if not iso:
        return ""
    y, m, d = iso.split("-")
    return f"{d}.{m}.{y}"


def to_excel(sheet: dict) -> bytes:
    workbook = Workbook()
    ws = workbook.active
    ws.title = {"hotel": "Rooming list", "checkin": "Check-in", "guide": "Настаняване"}[sheet["kind"]]
    english = sheet["kind"] != "guide"

    ws.append(["Enev Group"])
    ws.append([sheet["title"]])
    dates = f"{_date(sheet['check_in'])} – {_date(sheet['check_out'])}"
    ws.append([f"{'Group' if english else 'Група'}: {sheet['group']}",
               "", f"{'Check-in / out' if english else 'Настаняване / напускане'}: {dates}"])
    ws.append([sheet["summary"]])
    ws.append([])
    ws["A1"].font = Font(bold=True, color="B8873A")
    ws["A2"].font = Font(bold=True, size=14, color="192D49")

    header_row = ws.max_row + 1
    ws.append(sheet["columns"])
    for cell in ws[header_row]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill(fill_type="solid", fgColor="192D49")
        cell.alignment = Alignment(horizontal="center", vertical="center")

    line = Side(style="thin", color="C9BFAE")
    for row in sheet["rows"]:
        ws.append(row["cells"])
        if row["first"]:
            for cell in ws[ws.max_row]:
                cell.border = Border(top=line)
        if row["group"] == "staff":
            for cell in ws[ws.max_row]:
                cell.fill = PatternFill(fill_type="solid", fgColor="F3E6CC")
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(vertical="top", wrap_text=True)

    if english:
        ws.append([])
        ws.append(["Total"] + [f"{t}: {n}" for t, n in sheet["totals"].items() if n])
        ws.cell(row=ws.max_row, column=1).font = Font(bold=True)

    widths = {"guide": [6, 12, 30, 16, 30], "hotel": [6, 8, 34, 30], "checkin": [6, 8, 34, 26, 12]}[sheet["kind"]]
    for index, width in enumerate(widths):
        ws.column_dimensions[chr(ord("A") + index)].width = width
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    ws.print_title_rows = f"{header_row}:{header_row}"
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToHeight = 0

    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
