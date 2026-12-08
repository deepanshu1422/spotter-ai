from datetime import UTC, datetime

import httpx
import respx

from trips.services.weather import OPEN_METEO_URL, Forecast, get_forecasts, snap

T0 = int(datetime(2026, 1, 1, tzinfo=UTC).timestamp())


def test_interpolates_between_hours():
    fc = Forecast(T0, wind=(10, 20, 30), gust=(0, 0, 0), rain=(0, 0.2, 0), snow=(0, 0, 0))
    s = fc.at(datetime(2026, 1, 1, 0, 30, tzinfo=UTC))
    assert s.wind_mph == 15 and s.rain_in_hr == 0.1


def test_outside_horizon_is_unknown():
    fc = Forecast(T0, wind=(10, 20), gust=(0, 0), rain=(0, 0), snow=(0, 0))
    assert fc.at(datetime(2026, 1, 1, 2, tzinfo=UTC)) is None


def test_missing_values_are_unknown_not_calm():
    fc = Forecast(T0, wind=(10, None), gust=(0, 0), rain=(0, 0), snow=(0, 0))
    assert fc.at(datetime(2026, 1, 1, 0, 30, tzinfo=UTC)) is None


@respx.mock
def test_nearby_points_share_one_fetch():
    hourly = {"time": [T0, T0 + 3600], "wind_speed_10m": [5, 6], "wind_gusts_10m": [7, 8], "rain": [0, 0], "snowfall": [0, 0]}
    route = respx.get(OPEN_METEO_URL).mock(return_value=httpx.Response(200, json={"hourly": hourly}))
    pts = [(-100.01, 40.01), (-100.02, 40.02)]
    assert snap(pts[0]) == snap(pts[1])
    out = get_forecasts(pts)
    assert len(out) == 2 and out[0] is out[1]
    assert route.call_count == 1
    get_forecasts(pts)  # cached
    assert route.call_count == 1


@respx.mock
def test_rate_limit_raises_retryable_error(monkeypatch):
    import pytest

    from trips.services import weather

    monkeypatch.setattr(weather.time, "sleep", lambda _s: None)
    respx.get(OPEN_METEO_URL).mock(return_value=httpx.Response(429, json={"reason": "Minutely API request limit exceeded"}))
    with pytest.raises(weather.WeatherRateLimited):
        get_forecasts([(-80.0, 30.0)])
