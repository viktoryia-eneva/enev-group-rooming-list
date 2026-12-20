"""Auto-assign: a suggestion first, saved only on request, always inside the quota."""
from conftest import TRIP

from test_rooming_rules import new_room, new_stay, place

TRIP_ID = TRIP["id"]


def suggest(client, auth, stay, apply=False):
    response = client.post(f"/stays/{stay['id']}/auto-assign", headers=auth, json={"apply": apply})
    assert response.status_code == 200, response.text
    return response.json()


def rooms_by_people(result):
    return sorted(
        (r["room_type"], tuple(sorted(p.get("passenger_id") or -p["staff_id"] for p in r["people"])))
        for r in result["rooms"]
    )


def add_single(management, booking_id, passenger_id, name, gender):
    management.trip["bookings"].append({
        "id": booking_id, "client_name": name, "phone": "0888", "bus_id": 1, "places": 1, "missing_passengers": 0,
        "passengers": [{"id": passenger_id, "full_name": name, "latin_name": name, "gender": gender, "birth_year": 1970}],
    })


def test_families_get_their_rooms_and_staff_a_single(client, auth):
    stay = new_stay(client, auth, {"SGL": 2, "DBL": 1, "TPL": 1})
    guide = client.post(f"/trips/{TRIP_ID}/staff", headers=auth, json={"role": "guide", "name": "Стефка"}).json()
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == sorted([
        ("SGL", (-guide["id"],)),
        ("DBL", (1, 2)),
        ("TPL", (3, 4, 5)),
        ("SGL", (6,)),           # Борис travels alone, nobody to share with: the free single
    ])
    assert result["waiting"] == []


def test_a_suggestion_saves_nothing(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    assert suggest(client, auth, stay)["applied"] is False
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert rooming["rooms"] == []


def test_apply_saves_rooms_and_people(client, auth):
    stay = new_stay(client, auth, {"DBL": 1, "TPL": 1})
    assert suggest(client, auth, stay, apply=True)["applied"] is True
    rooming = client.get(f"/stays/{stay['id']}", headers=auth).json()
    assert sorted((r["room_type"], len(r["guests"])) for r in rooming["rooms"]) == [("DBL", 2), ("TPL", 3)]
    assert [p["passenger_id"] for p in rooming["unassigned"]] == [6]
    # Running it again changes nothing: everyone who could be placed is placed
    assert suggest(client, auth, stay)["rooms"] == []


def test_never_goes_above_the_quota(client, auth):
    stay = new_stay(client, auth, {"DBL": 1})
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == [("DBL", (1, 2))]
    assert sorted(w["passenger_id"] for w in result["waiting"]) == [3, 4, 5, 6]


def test_family_of_three_without_a_triple_is_split(client, auth):
    stay = new_stay(client, auth, {"DBL": 2})
    result = suggest(client, auth, stay)
    assert ("DBL", (3, 4)) in rooms_by_people(result)
    assert (5, "no_room") in [(w["passenger_id"], w["reason"]) for w in result["waiting"]]


def test_the_third_of_a_family_is_never_put_with_a_stranger(client, auth, management):
    add_single(management, 103, 7, "Елена Николова", "f")
    stay = new_stay(client, auth, {"DBL": 2, "TWIN": 1})
    result = suggest(client, auth, stay)
    assert all(5 not in people for _, people in rooms_by_people(result))   # Ния stays with the office
    assert (5, "no_room") in [(w["passenger_id"], w["reason"]) for w in result["waiting"]]


def only_people_alone(management, genders):
    management.trip["bookings"] = []
    for i, gender in enumerate(genders, start=20):
        add_single(management, 300 + i, i, f"Човек {i}", gender)


def test_people_alone_get_a_single_before_sharing(client, auth, management):
    only_people_alone(management, ["f", "f", "f"])
    stay = new_stay(client, auth, {"SGL": 1, "TWIN": 1})
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == [("SGL", (20,)), ("TWIN", (21, 22))]   # singles first, then share
    assert result["waiting"] == []


def test_people_alone_take_free_singles_when_there_is_no_twin(client, auth, management):
    only_people_alone(management, ["f", "f", None])
    stay = new_stay(client, auth, {"SGL": 3})
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == [("SGL", (20,)), ("SGL", (21,)), ("SGL", (22,))]
    assert result["waiting"] == []


def test_people_alone_share_a_triple_only_with_the_same_gender(client, auth, management):
    only_people_alone(management, ["f", "f", "f", "f", "f", "m", "m", None])
    stay = new_stay(client, auth, {"TPL": 4})
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == [("TPL", (20, 21, 22)), ("TPL", (23, 24)), ("TPL", (25, 26))]
    # Nobody knows whom the last one may share with: the office decides
    assert [(w["passenger_id"], w["reason"]) for w in result["waiting"]] == [(27, "alone")]


def test_paid_single_supplement_gets_a_single(client, auth, management):
    add_single(management, 103, 7, "Тодор Стоянов", "m")
    client.put(f"/trips/{TRIP_ID}/notes/7", headers=auth, json={"single_supplement": True})
    stay = new_stay(client, auth, {"SGL": 1, "TWIN": 1})
    result = suggest(client, auth, stay)
    assert ("SGL", (7,)) in rooms_by_people(result)


def test_people_alone_share_a_twin_only_with_the_same_gender(client, auth, management):
    add_single(management, 103, 7, "Тодор Стоянов", "m")
    add_single(management, 104, 8, "Елена Николова", "f")
    management.trip["bookings"] = [b for b in management.trip["bookings"] if b["id"] in (102, 103, 104)]
    stay = new_stay(client, auth, {"TWIN": 2})
    result = suggest(client, auth, stay)
    assert rooms_by_people(result) == [("TWIN", (6, 7))]            # Борис and Тодор
    assert [(w["passenger_id"], w["reason"]) for w in result["waiting"]] == [(8, "alone")]


def test_bigger_booking_is_split_into_a_triple_and_pairs(client, auth, management):
    management.trip["bookings"] = [{
        "id": 200, "client_name": "Голямо семейство", "phone": "0888", "bus_id": 1, "places": 5, "missing_passengers": 0,
        "passengers": [{"id": i, "full_name": f"Човек {i}", "latin_name": f"Person {i}", "gender": None, "birth_year": None}
                       for i in range(11, 16)],
    }]
    stay = new_stay(client, auth, {"TPL": 1, "DBL": 1})
    assert rooms_by_people(suggest(client, auth, stay)) == [("DBL", (14, 15)), ("TPL", (11, 12, 13))]


def test_empty_rooms_are_used_first_and_placed_people_stay(client, auth):
    stay = new_stay(client, auth, {"DBL": 2})
    existing = new_room(client, auth, stay, "DBL")
    taken = new_room(client, auth, stay, "DBL")
    place(client, auth, taken, passenger_id=6)
    result = suggest(client, auth, stay)
    assert [r["room_id"] for r in result["rooms"]] == [existing["id"]]
    assert all(6 not in [p.get("passenger_id") for p in r["people"]] for r in result["rooms"])
