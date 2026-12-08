"""Weather heatmap along the trip corridor, hour by hour for 0-48 h after departure.

The corridor is a band around every candidate route: points every `spacing` miles along each
route, repeated at fixed sideways offsets. Points are de-duplicated on a grid so overlapping
routes do not double the work, and the spacing grows with trip length to keep the point count
(and the weather API load) bounded.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from .geo import LonLat, local_vector_mi, offset_point
from .risk import heat_score
from .routing import Route
from .sampling import drive_time_at_mile
from .weather import get_forecasts

HOURS = 48
LATERAL_OFFSETS_MI = (-45, 0, 45)
TARGET_POINTS_PER_ROUTE = 28  # samples along each route before lateral fan-out
MIN_SPACING_MI = 12
DEDUPE_DEG = 0.35
WEATHER_CELL_DEG = 0.25  # coarser than checkpoints: a smooth field does not need 7-mile detail
MAX_POINTS = 220  # each point is one Open-Meteo "call" against its daily quota


def corridor_points(routes: list[Route]) -> list[LonLat]:
    longest = max(r.vertex_mi[-1] for r in routes)
    spacing = max(MIN_SPACING_MI, longest / TARGET_POINTS_PER_ROUTE)
    seen: set[tuple[int, int]] = set()
    points: list[LonLat] = []

    def add(p: LonLat) -> None:
        key = (round(p[0] / DEDUPE_DEG), round(p[1] / DEDUPE_DEG))
        if key not in seen:
            seen.add(key)
            points.append((round(p[0], 4), round(p[1], 4)))

    for route in routes:
        total = route.vertex_mi[-1]
        mile = 0.0
        while mile <= total + 1e-6:
            centre, _ = drive_time_at_mile(route, mile)
            ahead, _ = drive_time_at_mile(route, min(total, mile + 2))
            behind, _ = drive_time_at_mile(route, max(0.0, mile - 2))
            east, north = local_vector_mi(behind, ahead)
            norm = (east**2 + north**2) ** 0.5 or 1.0
            left = (-north / norm, east / norm)
            for off in LATERAL_OFFSETS_MI:
                add(offset_point(centre, left[0] * off, left[1] * off))
            mile += spacing
    return points[:MAX_POINTS]


def build_heatmap(points: list[LonLat], departure: datetime, load_lb: float) -> dict:
    forecasts = get_forecasts(points, cell_deg=WEATHER_CELL_DEG)
    hours = [departure + timedelta(hours=h) for h in range(HOURS + 1)]
    risk, wind, rain, snow = [], [], [], []
    for fc in forecasts:
        r_row, w_row, rn_row, s_row = [], [], [], []
        for when in hours:
            sample = fc.at(when)
            if sample is None:
                r_row.append(None)
                w_row.append(None)
                rn_row.append(None)
                s_row.append(None)
                continue
            r_row.append(heat_score(sample.wind_mph, sample.rain_in_hr, sample.snow_in_hr, load_lb))
            w_row.append(round(sample.wind_mph, 1))
            rn_row.append(round(sample.rain_in_hr, 3))
            s_row.append(round(sample.snow_in_hr, 3))
        risk.append(r_row)
        wind.append(w_row)
        rain.append(rn_row)
        snow.append(s_row)
    return {
        "hours": [h.isoformat() for h in hours],
        "points": [list(p) for p in points],
        "risk": risk,
        "wind": wind,
        "rain": rain,
        "snow": snow,
    }
