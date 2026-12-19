"""The guide's link: one hotel only, no password, ticks at check-in."""
from test_rooming_rules import new_room, new_stay, place


def guide(client, token):
    return {"X-Guide-Token": token}


def test_the_guide_sees_one_hotel_and_ticks_people(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    room = new_room(client, auth, stay, "DBL")
    guest = place(client, auth, room, passenger_id=1).json()

    assert client.get(f"/stays/{stay['id']}/guide-link", headers=auth).json()["active"] is False
    link = client.post(f"/stays/{stay['id']}/guide-link", headers=auth).json()
    assert link["active"] is True and len(link["token"]) > 30

    seen = client.get("/guide/stay", headers=guide(client, link["token"]))
    assert seen.status_code == 200
    body = seen.json()
    assert body["rooms"][0]["name"] == "DBL 1"
    person = body["rooms"][0]["guests"][0]
    assert person["name"] == "Иван Петров" and person["phone"] == "0888000001"
    assert "egn" not in str(body).lower() and "gender" not in body["rooms"][0]["guests"][0]
    assert "Мария Петрова" in body["without_room"]

    ticked = client.put(f"/guide/room-guests/{guest['id']}/check-in", headers=guide(client, link["token"]),
                        json={"checked": True})
    assert ticked.status_code == 200 and ticked.json()["checked_in_by"] == "guide"
    office = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert office["rooms"][0]["guests"][0]["checked_in_at"]

    # The office's login is not needed, and the office token does not open guide routes
    assert client.get("/guide/stay", headers=auth).status_code == 401


def test_a_new_or_stopped_link_closes_the_old_one(client, auth):
    stay = new_stay(client, auth, {"SGL": 1})
    first = client.post(f"/stays/{stay['id']}/guide-link", headers=auth).json()["token"]
    second = client.post(f"/stays/{stay['id']}/guide-link", headers=auth).json()["token"]
    assert client.get("/guide/stay", headers=guide(client, first)).status_code == 401
    assert client.get("/guide/stay", headers=guide(client, second)).status_code == 200
    assert client.delete(f"/stays/{stay['id']}/guide-link", headers=auth).json()["active"] is False
    assert client.get("/guide/stay", headers=guide(client, second)).status_code == 401


def test_a_guide_cannot_tick_someone_of_another_hotel(client, auth):
    one = new_stay(client, auth, {"SGL": 1})
    other = new_stay(client, auth, {"SGL": 1})
    guest = place(client, auth, new_room(client, auth, other, "SGL"), passenger_id=6).json()
    token = client.post(f"/stays/{one['id']}/guide-link", headers=auth).json()["token"]
    answer = client.put(f"/guide/room-guests/{guest['id']}/check-in", headers=guide(client, token), json={"checked": True})
    assert answer.status_code == 404


def test_no_link_for_a_stay_that_is_over(client, auth):
    stay = new_stay(client, auth)
    client.put(f"/stays/{stay['id']}", headers=auth, json={"hotel": "Old", "check_in": "2020-01-01", "check_out": "2020-01-03"})
    assert client.post(f"/stays/{stay['id']}/guide-link", headers=auth).status_code == 409
