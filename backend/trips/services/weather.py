"""Hourly forecasts from Open-Meteo (free, no key).

* Many locations are fetched per request (Open-Meteo accepts comma-separated coordinates),
  in parallel chunks.
* Points are snapped to a 0.1° cell (~7 mi) before fetching. That is about the native
  resolution of the underlying models, so nearby checkpoints share one forecast and repeat
  plans hit the cache instead of the API.
* Values are read at an exact timestamp by linear interpolation between the two bracketing
  hours. Open-Meteo's `rain`/`snowfall` are totals over the preceding hour, i.e. in/hr rates.
"""
from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime

import httpx
from django.conf import settings
from django.core.cache import cache

from .geo import LonLat

log = logging.getLogger(__name__)

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
CELL_DEG = 0.1
CHUNK = 100
MAX_PARALLEL = 2  # Open-Meteo rejects bursts of concurrent requests from one IP
RETRIES = 2
CACHE_TTL_S = 30 * 60
FORECAST_DAYS = 7
PAST_DAYS = 1
HOURLY_VARS = ("wind_speed_10m", "wind_gusts_10m", "rain", "snowfall")


class WeatherError(Exception):
    pass


class WeatherRateLimited(WeatherError):
    """Open-Meteo's per-minute quota is used up; the request can be retried shortly."""


@dataclass(frozen=True)
class Sample:
    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float


@dataclass(frozen=True)
class Forecast:
    start_ts: int  # unix seconds of the first hourly value
    wind: tuple[float | None, ...]
    gust: tuple[float | None, ...]
    rain: tuple[float | None, ...]
    snow: tuple[float | None, ...]

    @property
    def end_ts(self) -> int:
        return self.start_ts + (len(self.wind) - 1) * 3600

    def covers(self, when: datetime) -> bool:
        return self.start_ts <= when.timestamp() <= self.end_ts

    def at(self, when: datetime) -> Sample | None:
        """Interpolated conditions at `when`; None outside the horizon or where data is missing."""
        if not self.covers(when):
            return None
        pos = (when.timestamp() - self.start_ts) / 3600
        i = min(int(pos), len(self.wind) - 2)
        t = pos - i
        values = []
        for series in (self.wind, self.gust, self.rain, self.snow):
            a, b = series[i], series[i + 1]
            if a is None or b is None:
                return None
            values.append(a + (b - a) * t)
        return Sample(*values)


def snap(point: LonLat, cell_deg: float = CELL_DEG) -> tuple[float, float]:
    lon, lat = point
    return (round(round(lon / cell_deg) * cell_deg, 2), round(round(lat / cell_deg) * cell_deg, 2))


def _cache_key(cell: tuple[float, float]) -> str:
    return f"om:{cell[0]:.2f}:{cell[1]:.2f}"


def get_forecasts(points: list[LonLat], cell_deg: float = CELL_DEG) -> list[Forecast]:
    """Forecast for each input point (same order). Shared cells are fetched once.

    A coarser `cell_deg` (used by the heatmap) means fewer distinct locations, so fewer calls
    against Open-Meteo's per-minute quota and more cache hits between trips.
    """
    cells = [snap(p, cell_deg) for p in points]
    unique = list(dict.fromkeys(cells))
    found: dict[tuple[float, float], Forecast] = {}
    missing = []
    for cell in unique:
        hit = cache.get(_cache_key(cell))
        if hit is None:
            missing.append(cell)
        else:
            found[cell] = hit

    chunks = [missing[i : i + CHUNK] for i in range(0, len(missing), CHUNK)]
    if chunks:
        with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL, len(chunks))) as pool:
            for chunk, forecasts in zip(chunks, pool.map(_fetch_chunk, chunks)):
                for cell, fc in zip(chunk, forecasts):
                    found[cell] = fc
                    cache.set(_cache_key(cell), fc, CACHE_TTL_S)
    return [found[c] for c in cells]


def _fetch_chunk(cells: list[tuple[float, float]]) -> list[Forecast]:
    params = {
        "latitude": ",".join(f"{lat:.2f}" for _, lat in cells),
        "longitude": ",".join(f"{lon:.2f}" for lon, _ in cells),
        "hourly": ",".join(HOURLY_VARS),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "GMT",
        "timeformat": "unixtime",
        "forecast_days": FORECAST_DAYS,
        "past_days": PAST_DAYS,
    }
    try:
        with httpx.Client(timeout=settings.HTTP_TIMEOUT_S) as client:
            for attempt in range(RETRIES + 1):
                resp = client.get(OPEN_METEO_URL, params=params)
                if resp.status_code != 429 or attempt == RETRIES:
                    break
                time.sleep(0.8 * 2**attempt)  # short burst limit: back off and retry
    except httpx.HTTPError as exc:
        raise WeatherError(f"Weather service unreachable: {exc}") from exc
    if resp.status_code == 429:
        raise WeatherRateLimited("The weather service is busy (per-minute limit). Try again in a minute.")
    if resp.status_code != 200:
        reason = resp.json().get("reason") if "json" in resp.headers.get("content-type", "") else None
        raise WeatherError(f"Weather service error: {reason or resp.status_code}")
    data = resp.json()
    items = data if isinstance(data, list) else [data]
    if len(items) != len(cells):
        raise WeatherError("Weather service returned an unexpected number of locations.")
    return [_to_forecast(item["hourly"]) for item in items]


def _to_forecast(hourly: dict) -> Forecast:
    def series(name: str) -> tuple[float | None, ...]:
        # Open-Meteo uses null for hours no model covers; keep it so those hours read as unknown.
        return tuple(float(v) if v is not None else None for v in hourly[name])

    return Forecast(
        start_ts=int(hourly["time"][0]),
        wind=series("wind_speed_10m"),
        gust=series("wind_gusts_10m"),
        rain=series("rain"),
        snow=series("snowfall"),
    )
