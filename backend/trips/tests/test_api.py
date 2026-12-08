from datetime import timedelta
from unittest import mock

import pytest
from django.utils import timezone
from rest_framework.test import APIClient


@pytest.fixture
def client():
    return APIClient()


def body(**overrides):
    data = {
        "origin": {"label": "Denver", "lat": 39.74, "lon": -104.99},
        "destination": {"label": "Chicago", "lat": 41.88, "lon": -87.63},
        "departure": (timezone.now() + timedelta(hours=1)).isoformat(),
        "load_lb": 42000,
        "interval_mi": 25,
    }
    data.update(overrides)
    return data


def test_rejects_bad_interval(client):
    resp = client.post("/api/trips/plan", body(interval_mi=30), format="json")
    assert resp.status_code == 400 and "interval_mi" in resp.json()


def test_rejects_far_future_departure(client):
    resp = client.post("/api/trips/plan", body(departure=(timezone.now() + timedelta(days=9)).isoformat()), format="json")
    assert resp.status_code == 400 and "departure" in resp.json()


def test_plan_passes_parsed_input(client):
    with mock.patch("trips.views.plan_trip", return_value={"routes": []}) as plan:
        resp = client.post("/api/trips/plan", body(), format="json")
    assert resp.status_code == 200
    kwargs = plan.call_args.kwargs
    assert kwargs["origin"] == (-104.99, 39.74)
    assert kwargs["interval_mi"] == 25 and kwargs["hours_of_service"] is True


def test_routing_error_is_422(client):
    from trips.services.routing import RoutingError

    with mock.patch("trips.views.plan_trip", side_effect=RoutingError("no route")):
        resp = client.post("/api/trips/plan", body(), format="json")
    assert resp.status_code == 422 and resp.json() == {"error": "no route"}


def test_health(client):
    assert client.get("/api/health").json() == {"ok": True}


def test_weather_rate_limit_is_503_with_retry_after(client):
    from trips.services.weather import WeatherRateLimited

    with mock.patch("trips.views.plan_trip", side_effect=WeatherRateLimited("busy")):
        resp = client.post("/api/trips/plan", body(), format="json")
    assert resp.status_code == 503 and resp["Retry-After"] == "30"
