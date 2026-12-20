"""Management's trips are kept for a few seconds, never longer."""
import management_client


def test_a_trip_is_asked_for_once_and_then_again_after_a_while(monkeypatch):
    calls = []
    monkeypatch.setattr(management_client, "_get", lambda path: calls.append(path) or {"id": 7, "bookings": []})
    clock = [1000.0]
    monkeypatch.setattr(management_client.time, "monotonic", lambda: clock[0])
    management_client.forget_trips()

    first = management_client.fetch_trip(7)
    first["changed"] = True                      # a caller's change stays its own
    assert management_client.fetch_trip(7) == {"id": 7, "bookings": []}
    assert len(calls) == 1

    clock[0] += management_client.TRIP_CACHE_SECONDS
    management_client.fetch_trip(7)
    assert len(calls) == 2

    management_client.forget_trips()
    management_client.fetch_trip(7)
    assert len(calls) == 3
