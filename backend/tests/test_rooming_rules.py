"""The rooming rules the office relies on: capacity, one bed per person,
the hotel's quota, and nobody silently disappearing."""
import json

import pytest

import backup_db
from conftest import TEST_PASSWORD, TRIP

TRIP_ID = TRIP["id"]


def new_stay(client, auth, quota=None):
    response = client.post(f"/trips/{TRIP_ID}/stays", headers=auth, json={})
    assert response.status_code == 201, response.text
    stay = response.json()
    if quota:
        saved = client.put(f"/stays/{stay['id']}/quota", headers=auth, json=quota)
        assert saved.status_code == 200, saved.text
    return stay


def new_room(client, auth, stay, room_type):
    response = client.post(f"/stays/{stay['id']}/rooms", headers=auth, json={"room_type": room_type})
    assert response.status_code == 201, response.text
    return response.json()


def place(client, auth, room, passenger_id=None, staff_id=None):
    body = {"passenger_id": passenger_id} if passenger_id else {"staff_id": staff_id}
    return client.post(f"/rooms/{room['id']}/guests", headers=auth, json=body)


# ---- Login ----

def test_api_requires_login(client):
    assert client.get("/trips").status_code == 401
    assert client.get("/trips", headers={"Authorization": "Bearer not-a-token"}).status_code == 401


def test_login_with_the_shared_password(client):
    assert client.post("/auth/login", json={"password": "wrong"}).status_code == 401
    ok = client.post("/auth/login", json={"password": TEST_PASSWORD})
    assert ok.status_code == 200
    assert client.get("/auth/check", headers={"Authorization": f"Bearer {ok.json()['access_token']}"}).status_code == 200


def test_login_is_slowed_down_after_wrong_passwords(client):
    for _ in range(5):
        assert client.post("/auth/login", json={"password": "wrong"}).status_code == 401
    blocked = client.post("/auth/login", json={"password": TEST_PASSWORD})
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0


# ---- Trips and stays ----

def test_trips_come_from_management(client, auth):
    trips = client.get("/trips", headers=auth).json()
    assert [(t["id"], t["destination"], t["stays"]) for t in trips] == [(TRIP_ID, "Виена", 0)]


def test_stay_takes_hotel_and_dates_from_the_trip(client, auth):
    stay = new_stay(client, auth)
    assert (stay["hotel"], stay["check_in"], stay["check_out"]) == ("Hotel Lindenhof", "2027-03-12", "2027-03-15")
    second = client.post(f"/trips/{TRIP_ID}/stays", headers=auth, json={"hotel": "Hotel Salzburg"}).json()
    assert second["position"] == 2


def test_unknown_trip(client, auth):
    assert client.post("/trips/999/stays", headers=auth, json={}).status_code == 404


def test_check_out_cannot_be_before_check_in(client, auth):
    response = client.post(f"/trips/{TRIP_ID}/stays", headers=auth,
                           json={"check_in": "2027-03-15", "check_out": "2027-03-12"})
    assert response.status_code == 422


def test_management_down_gives_a_clear_message(client, auth, management):
    management.down = True
    response = client.get("/trips", headers=auth)
    assert response.status_code == 502
    assert "not reachable" in response.json()["detail"]


# ---- Quota ----

def test_rooms_never_go_above_the_quota(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    new_room(client, auth, stay, "DBL")
    over = client.post(f"/stays/{stay['id']}/rooms", headers=auth, json={"room_type": "DBL"})
    assert over.status_code == 400
    assert client.post(f"/stays/{stay['id']}/rooms", headers=auth, json={"room_type": "SGL"}).status_code == 400


def test_quota_cannot_drop_below_existing_rooms(client, auth):
    stay = new_stay(client, auth, {"TWIN": 2})
    new_room(client, auth, stay, "TWIN")
    new_room(client, auth, stay, "TWIN")
    assert client.put(f"/stays/{stay['id']}/quota", headers=auth, json={"TWIN": 1}).status_code == 400
    assert client.put(f"/stays/{stay['id']}/quota", headers=auth, json={"TWIN": 3}).status_code == 200


def test_changing_a_room_type_respects_quota_and_capacity(client, auth):
    stay = new_stay(client, auth, {"DBL": 1, "SGL": 1})
    dbl = new_room(client, auth, stay, "DBL")
    sgl = new_room(client, auth, stay, "SGL")
    assert place(client, auth, dbl, passenger_id=1).status_code == 201
    assert place(client, auth, dbl, passenger_id=2).status_code == 201
    # No free SGL in the quota, and two people would not fit anyway
    assert client.put(f"/rooms/{dbl['id']}", headers=auth, json={"room_type": "SGL"}).status_code == 400
    client.delete(f"/rooms/{sgl['id']}", headers=auth)
    assert client.put(f"/rooms/{dbl['id']}", headers=auth, json={"room_type": "SGL"}).status_code == 400
    # A room number can always be changed
    renamed = client.put(f"/rooms/{dbl['id']}", headers=auth, json={"room_type": "DBL", "number": "204"})
    assert renamed.json()["number"] == "204"


# ---- Capacity and one bed per person ----

@pytest.mark.parametrize("room_type, fits", [("SGL", 1), ("DBL", 2), ("TWIN", 2), ("TPL", 3)])
def test_a_room_never_holds_more_than_its_type_allows(client, auth, room_type, fits):
    stay = new_stay(client, auth, {room_type: 1})
    room = new_room(client, auth, stay, room_type)
    for passenger_id in range(1, fits + 1):
        assert place(client, auth, room, passenger_id=passenger_id).status_code == 201
    over = place(client, auth, room, passenger_id=fits + 1)
    assert over.status_code == 400
    assert "full" in over.json()["detail"]


def test_a_person_is_in_one_room_per_stay(client, auth):
    stay = new_stay(client, auth, {"DBL": 2})
    first, second = new_room(client, auth, stay, "DBL"), new_room(client, auth, stay, "DBL")
    assert place(client, auth, first, passenger_id=1).status_code == 201
    assert place(client, auth, second, passenger_id=1).status_code == 400
    # In the next hotel of the tour the same person gets a bed again
    other = new_stay(client, auth, {"DBL": 1})
    assert place(client, auth, new_room(client, auth, other, "DBL"), passenger_id=1).status_code == 201


def test_moving_a_person_checks_the_target_room(client, auth):
    stay = new_stay(client, auth, {"SGL": 1, "DBL": 1})
    sgl, dbl = new_room(client, auth, stay, "SGL"), new_room(client, auth, stay, "DBL")
    ivan = place(client, auth, dbl, passenger_id=1).json()
    place(client, auth, sgl, passenger_id=6)
    assert client.put(f"/room-guests/{ivan['id']}", headers=auth, json={"room_id": sgl["id"]}).status_code == 400
    assert client.put(f"/room-guests/{ivan['id']}", headers=auth, json={"room_id": dbl["id"]}).status_code == 200
    other_stay = new_stay(client, auth, {"DBL": 1})
    elsewhere = new_room(client, auth, other_stay, "DBL")
    assert client.put(f"/room-guests/{ivan['id']}", headers=auth, json={"room_id": elsewhere["id"]}).status_code == 400


def test_only_passengers_of_the_trip_can_be_placed(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    room = new_room(client, auth, stay, "DBL")
    assert place(client, auth, room, passenger_id=999).status_code == 400
    both = client.post(f"/rooms/{room['id']}/guests", headers=auth, json={"passenger_id": 1, "staff_id": 1})
    assert both.status_code == 422


# ---- Staff ----

def test_staff_get_a_room_like_anyone_else(client, auth):
    stay = new_stay(client, auth, {"SGL": 1})
    room = new_room(client, auth, stay, "SGL")
    guide = client.post(f"/trips/{TRIP_ID}/staff", headers=auth,
                        json={"role": "guide", "name": "Стефка Иванова", "phone": "0888111222"}).json()
    assert place(client, auth, room, staff_id=guide["id"]).status_code == 201
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert rooming["rooms"][0]["guests"][0] == {
        "guest_id": rooming["rooms"][0]["guests"][0]["guest_id"],
        "kind": "staff", "staff_id": guide["id"], "name": "Стефка Иванова", "role": "guide", "phone": "0888111222",
        "checked_in_at": None,
    }
    assert client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "chef", "name": "X"}).status_code == 422


def test_staff_of_another_trip_cannot_be_placed(client, auth):
    stay = new_stay(client, auth, {"SGL": 1})
    room = new_room(client, auth, stay, "SGL")
    assert place(client, auth, room, staff_id=12345).status_code == 400


# ---- Notes and the single supplement ----

def test_single_supplement_and_note_show_in_the_rooming(client, auth):
    stay = new_stay(client, auth, {"SGL": 1})
    room = new_room(client, auth, stay, "SGL")
    saved = client.put(f"/trips/{TRIP_ID}/notes/6", headers=auth,
                       json={"note": "Late arrival", "single_supplement": True})
    assert saved.status_code == 200
    place(client, auth, room, passenger_id=6)
    guest = client.get(f"/stays/{stay['id']}", headers=auth).json()["rooms"][0]["guests"][0]
    assert (guest["latin_name"], guest["note"], guest["single_supplement"]) == ("Boris Lazarov", "Late arrival", True)
    assert client.put(f"/trips/{TRIP_ID}/notes/999", headers=auth, json={}).status_code == 400


# ---- The full picture ----

def test_rooming_lists_who_is_still_without_a_room(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    room = new_room(client, auth, stay, "DBL")
    place(client, auth, room, passenger_id=1)
    place(client, auth, room, passenger_id=2)
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert rooming["quota"] == {"SGL": 0, "DBL": 1, "TWIN": 0, "TPL": 0}
    assert [g["name"] for g in rooming["rooms"][0]["guests"]] == ["Иван Петров", "Мария Петрова"]
    assert sorted(p["passenger_id"] for p in rooming["unassigned"]) == [3, 4, 5, 6]


def test_someone_who_left_the_trip_is_shown_not_dropped(client, auth, management):
    stay = new_stay(client, auth, {"SGL": 1})
    room = new_room(client, auth, stay, "SGL")
    place(client, auth, room, passenger_id=6)
    management.cancel_booking(102)
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    guest = rooming["rooms"][0]["guests"][0]
    assert guest["passenger_id"] == 6 and guest["left_trip"] is True
    assert [g["passenger_id"] for g in rooming["left_trip"]] == [6]
    assert 6 not in [p.get("passenger_id") for p in rooming["unassigned"]]


def test_deleting_a_room_frees_its_people(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    room = new_room(client, auth, stay, "DBL")
    place(client, auth, room, passenger_id=1)
    assert client.delete(f"/rooms/{room['id']}", headers=auth).status_code == 200
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert rooming["rooms"] == []
    assert 1 in [p.get("passenger_id") for p in rooming["unassigned"]]


# ---- Backups ----

def test_backup_holds_every_rooming_table(client, auth, tmp_path):
    stay = new_stay(client, auth, {"DBL": 1})
    place(client, auth, new_room(client, auth, stay, "DBL"), passenger_id=1)
    target = backup_db.make_backup(tmp_path)
    data = json.loads(target.read_text(encoding="utf-8"))
    assert target.name.startswith("enev_rooming_")
    assert set(backup_db.TABLES) <= set(data)
    assert data["_meta"]["counts"]["room_guests"] == 1
    assert data["room_guests"][0]["passenger_id"] == 1


def test_two_people_in_full_rooms_can_swap(client, auth):
    stay = new_stay(client, auth, {"DBL": 2})
    first, second = new_room(client, auth, stay, "DBL"), new_room(client, auth, stay, "DBL")
    a = place(client, auth, first, passenger_id=1).json()
    place(client, auth, first, passenger_id=2)
    b = place(client, auth, second, passenger_id=3).json()
    place(client, auth, second, passenger_id=4)

    response = client.post(f"/room-guests/{a['id']}/swap", headers=auth, json={"other_guest_id": b["id"]})
    assert response.status_code == 200, response.text
    rooms = {r["id"]: sorted(g["passenger_id"] for g in r["guests"])
             for r in client.get(f"/stays/{stay['id']}", headers=auth).json()["rooms"]}
    assert rooms == {first["id"]: [2, 3], second["id"]: [1, 4]}


def test_swap_only_inside_one_hotel(client, auth):
    one, two = new_stay(client, auth, {"DBL": 1}), new_stay(client, auth, {"DBL": 1})
    a = place(client, auth, new_room(client, auth, one, "DBL"), passenger_id=1).json()
    b = place(client, auth, new_room(client, auth, two, "DBL"), passenger_id=3).json()
    response = client.post(f"/room-guests/{a['id']}/swap", headers=auth, json={"other_guest_id": b["id"]})
    assert response.status_code == 400


def test_the_same_person_is_not_added_to_the_staff_twice(client, auth):
    first = client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "guide", "name": "Стефка Иванова"})
    assert first.status_code == 201
    again = client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "escort", "name": "  стефка иванова "})
    assert again.status_code == 409
    assert "already in the staff" in again.json()["detail"]


def test_an_organizer_can_join_the_staff(client, auth):
    response = client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "organizer", "name": "Мария Петрова"})
    assert response.status_code == 201
    wrong = client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "cook", "name": "Иван Иванов"})
    assert wrong.status_code == 422


def test_rooms_can_follow_the_quota(client, auth):
    stay = new_stay(client, auth)
    url = f"/stays/{stay['id']}/quota?rooms=follow"
    assert client.put(url, headers=auth, json={"SGL": 1, "DBL": 2, "TWIN": 0, "TPL": 0}).status_code == 200
    rooms = client.get(f"/stays/{stay['id']}", headers=auth).json()["rooms"]
    assert sorted(r["room_type"] for r in rooms) == ["DBL", "DBL", "SGL"]

    # Lowering removes an empty room, never one with people in it
    dbl = [r for r in rooms if r["room_type"] == "DBL"]
    assert place(client, auth, dbl[0], passenger_id=1).status_code == 201
    assert client.put(url, headers=auth, json={"SGL": 1, "DBL": 1, "TWIN": 0, "TPL": 0}).status_code == 200
    rooms = client.get(f"/stays/{stay['id']}", headers=auth).json()["rooms"]
    assert [r["id"] for r in rooms if r["room_type"] == "DBL"] == [dbl[0]["id"]]

    refused = client.put(url, headers=auth, json={"SGL": 1, "DBL": 0, "TWIN": 0, "TPL": 0})
    assert refused.status_code == 400
    assert "before lowering the quota" in refused.json()["detail"]
