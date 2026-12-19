"""The printed lists: hotel lists use Latin names and never show phones or
gender; the guide's list shows Cyrillic names and the client's phone; people
who left the trip are on no list; Excel holds the same table."""
from io import BytesIO

from openpyxl import load_workbook

from conftest import TRIP
from test_rooming_rules import new_room, new_stay, place

TRIP_ID = TRIP["id"]


def setup_rooming(client, auth):
    stay = new_stay(client, auth, {"SGL": 1, "DBL": 1, "TPL": 1})
    guide = client.post(f"/trips/{TRIP_ID}/staff", headers=auth,
                        json={"role": "guide", "name": "Стефка Иванова", "phone": "0899111222"}).json()
    single = new_room(client, auth, stay, "SGL")
    double = new_room(client, auth, stay, "DBL")
    triple = new_room(client, auth, stay, "TPL")
    place(client, auth, single, staff_id=guide["id"])
    place(client, auth, double, passenger_id=1)
    place(client, auth, double, passenger_id=2)
    for pid in (3, 4, 5):
        place(client, auth, triple, passenger_id=pid)
    client.put(f"/trips/{TRIP_ID}/notes/1", headers=auth, json={"note": "Ground floor please"})
    return stay


def get_list(client, auth, stay, kind):
    response = client.get(f"/stays/{stay['id']}/lists/{kind}", headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


def all_text(sheet):
    return " ".join(str(c) for row in sheet["rows"] for c in row["cells"])


def test_hotel_list_has_latin_names_and_no_phones(client, auth):
    stay = setup_rooming(client, auth)
    sheet = get_list(client, auth, stay, "hotel")
    text = all_text(sheet)
    assert "Ivan Petrov" in text and "Иван" not in text
    assert "Stefka Ivanova" in text and "Tour guide" in text      # staff names transliterated
    assert "0888" not in text and "0899" not in text
    assert "Ground floor please" in text
    assert sheet["totals"] == {"SGL": 1, "DBL": 1, "TWIN": 0, "TPL": 1}
    assert sheet["people"] == 6
    assert sheet["waiting"] == 1                                   # Борис has no room
    assert [r["cells"][1] for r in sheet["rows"] if r["first"]] == ["SGL", "DBL", "TPL"]


def test_checkin_list_has_room_number_column(client, auth):
    stay = setup_rooming(client, auth)
    sheet = get_list(client, auth, stay, "checkin")
    assert sheet["columns"][-1] == "Room No."
    assert all(len(r["cells"]) == 5 for r in sheet["rows"])


def test_guide_list_has_staff_first_cyrillic_names_and_phones(client, auth):
    stay = setup_rooming(client, auth)
    sheet = get_list(client, auth, stay, "guide")
    assert sheet["rows"][0]["group"] == "staff"
    assert sheet["rows"][0]["cells"][2] == "Стефка Иванова"
    assert sheet["rows"][0]["cells"][3] == "0899111222"
    text = all_text(sheet)
    assert "Иван Петров" in text and "0888000001" in text and "0888000002" in text


def test_people_who_left_the_trip_are_on_no_list(client, auth, management):
    stay = setup_rooming(client, auth)
    management.cancel_booking(100)                                 # Иван and Мария
    for kind in ("hotel", "guide"):
        text = all_text(get_list(client, auth, stay, kind))
        assert "Ivan Petrov" not in text and "Иван Петров" not in text
    assert get_list(client, auth, stay, "hotel")["totals"]["DBL"] == 0


def test_excel_holds_the_same_list(client, auth):
    stay = setup_rooming(client, auth)
    response = client.get(f"/stays/{stay['id']}/lists/hotel/excel", headers=auth)
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    sheet = load_workbook(BytesIO(response.content)).active
    values = [str(c.value) for row in sheet.iter_rows() for c in row if c.value is not None]
    assert "Guest name" in values and "Ivan Petrov" in values
    assert not any("0888" in v for v in values)


def test_unknown_list_and_login_required(client, auth):
    stay = setup_rooming(client, auth)
    assert client.get(f"/stays/{stay['id']}/lists/secret", headers=auth).status_code == 404
    assert client.get(f"/stays/{stay['id']}/lists/hotel").status_code == 401
