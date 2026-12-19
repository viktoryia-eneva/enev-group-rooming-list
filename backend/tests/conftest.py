"""Test setup: every test gets a brand-new, empty schema in the TEST database,
a test password, and a fake Management (Management itself is never called).

The test database address comes from ENEV_TEST_DATABASE_URL (an environment
variable, or a line in backend/local-secrets.txt). Tests only ever touch the
"rooming_pytest" schema, which is dropped and rebuilt before every test.
"""
import copy
import os
import sys
from pathlib import Path

import pytest

TEST_PASSWORD = "test-password-only-for-tests"
TEST_SCHEMA = "rooming_pytest"
BACKEND = Path(__file__).resolve().parent.parent


def _test_database_url():
    url = os.environ.get("ENEV_TEST_DATABASE_URL", "")
    secrets = BACKEND / "local-secrets.txt"

    if not url and secrets.exists():
        for line in secrets.read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition("=")
            if key.strip() == "ENEV_TEST_DATABASE_URL":
                url = value.strip()

    if not url:
        pytest.exit(
            "ENEV_TEST_DATABASE_URL is not set - run setup_secrets.py or add the TEST "
            "database address to backend/local-secrets.txt",
            returncode=2,
        )

    return url


os.environ["ENEV_DATABASE_URL"] = _test_database_url()
os.environ["ENEV_DB_SCHEMA"] = TEST_SCHEMA
os.environ["ENEV_SECRET_KEY"] = "test-secret-key-only-for-tests-0123456789abcdef"
os.environ.pop("ENEV_ENABLE_DOCS", None)
os.environ.pop("ENEV_MANAGEMENT_URL", None)

sys.path.insert(0, str(BACKEND))

from auth import hash_password  # noqa: E402

os.environ["ENEV_PASSWORD_HASH"] = hash_password(TEST_PASSWORD)

import database  # noqa: E402
import main  # noqa: E402
import management_client  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

assert database.DB_SCHEMA == TEST_SCHEMA, "tests must never use the real schema"

# What Management's door would answer: one trip, three active bookings.
TRIP = {
    "id": 7,
    "destination": "Виена",
    "departure_date": "2027-03-12",
    "return_date": "2027-03-15",
    "hotel": "Hotel Lindenhof",
    "buses": [{"id": 1, "name": "Bus 1", "guide": "Стефка Иванова"}],
    "bookings": [
        {"id": 100, "client_name": "Иван Петров", "phone": "0888000001", "bus_id": 1, "places": 2,
         "missing_passengers": 0, "passengers": [
             {"id": 1, "full_name": "Иван Петров", "latin_name": "Ivan Petrov", "gender": "m", "birth_year": 1975},
             {"id": 2, "full_name": "Мария Петрова", "latin_name": "Mariya Petrova", "gender": "f", "birth_year": 1977},
         ]},
        {"id": 101, "client_name": "Петя Георгиева", "phone": "0888000002", "bus_id": 1, "places": 3,
         "missing_passengers": 0, "passengers": [
             {"id": 3, "full_name": "Петя Георгиева", "latin_name": "Petya Georgieva", "gender": "f", "birth_year": 1980},
             {"id": 4, "full_name": "Калин Георгиев", "latin_name": "Kalin Georgiev", "gender": "m", "birth_year": 1979},
             {"id": 5, "full_name": "Ния Георгиева", "latin_name": "Niya Georgieva", "gender": "f", "birth_year": 2012},
         ]},
        {"id": 102, "client_name": "Борис Лазаров", "phone": "0888000003", "bus_id": 1, "places": 1,
         "missing_passengers": 0, "passengers": [
             {"id": 6, "full_name": "Борис Лазаров", "latin_name": "Boris Lazarov", "gender": "m", "birth_year": 1968},
         ]},
    ],
}


class FakeManagement:
    def __init__(self):
        self.trip = copy.deepcopy(TRIP)
        self.down = False

    def fetch_trips(self):
        self._check()
        return [{k: v for k, v in self.trip.items() if k != "bookings"}]

    def fetch_trip(self, trip_id):
        self._check()
        if trip_id != self.trip["id"]:
            raise management_client.TripNotFound()
        return copy.deepcopy(self.trip)

    def cancel_booking(self, booking_id):
        self.trip["bookings"] = [b for b in self.trip["bookings"] if b["id"] != booking_id]

    def _check(self):
        if self.down:
            raise management_client.ManagementUnavailable("Enev Group Management is not reachable right now")


@pytest.fixture()
def management(monkeypatch):
    fake = FakeManagement()
    monkeypatch.setattr(management_client, "fetch_trips", fake.fetch_trips)
    monkeypatch.setattr(management_client, "fetch_trip", fake.fetch_trip)
    return fake


@pytest.fixture()
def client(management):
    # Fresh, empty schema for every test
    with database.get_connection() as connection:
        connection.execute(f"DROP SCHEMA IF EXISTS {TEST_SCHEMA} CASCADE")
    database.create_tables()

    main.reset_login_limits()
    with TestClient(main.app) as test_client:
        yield test_client


@pytest.fixture()
def auth(client):
    response = client.post("/auth/login", json={"password": TEST_PASSWORD})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}
