"""Checkpoint sampling and truck ETAs along a route.

A checkpoint is placed every `interval_mi` miles from the origin, plus one at the destination.
Its ETA is departure + elapsed time, where elapsed time is:

1. driving time from the provider's own per-edge durations (so slow city miles and fast
   interstate miles are both honoured, rather than assuming an average speed), and
2. optionally, FMCSA hours-of-service stops for a solo property-carrying driver:
   a 30-minute break after 8 hours of driving and a 10-hour off-duty reset after
   11 hours of driving. A 17-hour drive therefore arrives ~10.5 hours later than the
   raw routing time says, which moves every downstream weather sample.
"""
from __future__ import annotations

import bisect
from dataclasses import dataclass
from datetime import datetime, timedelta

from .geo import LonLat, lerp, lerp_point
from .routing import Route

HOURS = 3600.0
HOS_BREAK_AFTER_S = 8 * HOURS
HOS_BREAK_S = 0.5 * HOURS
HOS_SHIFT_DRIVE_S = 11 * HOURS
HOS_RESET_S = 10 * HOURS


@dataclass(frozen=True)
class Stop:
    kind: str  # "break" | "rest"
    drive_s: float
    start_offset_s: float  # wall-clock seconds after departure the stop begins
    duration_s: float


def hos_stops(total_drive_s: float) -> list[Stop]:
    """Mandatory stops strictly before arrival, in order."""
    stops: list[Stop] = []
    added = 0.0
    shift_start = 0.0
    while True:
        brk = shift_start + HOS_BREAK_AFTER_S
        rest = shift_start + HOS_SHIFT_DRIVE_S
        if brk < total_drive_s:
            stops.append(Stop("break", brk, brk + added, HOS_BREAK_S))
            added += HOS_BREAK_S
        if rest < total_drive_s:
            stops.append(Stop("rest", rest, rest + added, HOS_RESET_S))
            added += HOS_RESET_S
            shift_start = rest
        else:
            return stops


def wall_offset_s(drive_s: float, stops: list[Stop]) -> float:
    """Elapsed wall-clock time when the truck has driven `drive_s` seconds."""
    return drive_s + sum(s.duration_s for s in stops if s.drive_s < drive_s)


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float
    point: LonLat
    drive_s: float
    eta: datetime


def drive_time_at_mile(route: Route, mile: float) -> tuple[LonLat, float]:
    """Interpolated position and cumulative driving seconds at a distance along the route."""
    miles = route.vertex_mi
    if mile <= 0:
        return route.coords[0], 0.0
    if mile >= miles[-1]:
        return route.coords[-1], route.vertex_time_s[-1]
    i = bisect.bisect_right(miles, mile)  # miles[i-1] <= mile < miles[i]
    span = miles[i] - miles[i - 1]
    t = (mile - miles[i - 1]) / span if span > 0 else 0.0
    return (
        lerp_point(route.coords[i - 1], route.coords[i], t),
        lerp(route.vertex_time_s[i - 1], route.vertex_time_s[i], t),
    )


def sample_checkpoints(
    route: Route, departure: datetime, interval_mi: float, stops: list[Stop]
) -> list[Checkpoint]:
    total = route.vertex_mi[-1]
    marks = [i * interval_mi for i in range(int(total // interval_mi) + 1)]
    # Always end at the destination; skip a duplicate if the trip is an exact multiple.
    if total - marks[-1] > 0.05:
        marks.append(total)

    # Per-edge times can sum slightly off the provider total; scale to the provider total.
    scale = _time_scale(route)
    out = []
    for idx, mile in enumerate(marks):
        point, drive_s = drive_time_at_mile(route, mile)
        drive_s *= scale
        eta = departure + timedelta(seconds=wall_offset_s(drive_s, stops))
        out.append(Checkpoint(index=idx, mile=mile, point=point, drive_s=drive_s, eta=eta))
    return out


def timeline(route: Route, stops: list[Stop], min_spacing_mi: float = 0.25) -> tuple[list[LonLat], list[int]]:
    """Thinned geometry for the client plus wall-clock seconds after departure at each vertex.

    Used by the map to place the truck at any slider hour. Each HOS stop appears as two vertices
    at the same spot (stop start, stop end) so interpolating between vertices keeps the truck
    parked during the stop. Thinning keeps payloads small (~9k -> ~3k vertices for 1,000 miles).
    """
    scale = _time_scale(route)
    coords: list[LonLat] = []
    times: list[int] = []
    pending = list(stops)
    last_mi = -1e9
    n = len(route.coords)
    for i, (pt, mi, ts) in enumerate(zip(route.coords, route.vertex_mi, route.vertex_time_s)):
        drive_s = ts * scale
        while pending and pending[0].drive_s < drive_s:
            stop = pending.pop(0)
            spot = _rounded(drive_time_point(route, stop.drive_s / scale))
            coords += [spot, spot]
            times += [round(stop.start_offset_s), round(stop.start_offset_s + stop.duration_s)]
            last_mi = mi
        if mi - last_mi >= min_spacing_mi or i in (0, n - 1):
            coords.append(_rounded(pt))
            times.append(round(wall_offset_s(drive_s, stops)))
            last_mi = mi
    return coords, times


def drive_time_point(route: Route, raw_drive_s: float) -> LonLat:
    """Position after `raw_drive_s` seconds of provider driving time."""
    times = route.vertex_time_s
    i = min(max(1, bisect.bisect_left(times, raw_drive_s)), len(times) - 1)
    span = times[i] - times[i - 1]
    t = (raw_drive_s - times[i - 1]) / span if span > 0 else 0.0
    return lerp_point(route.coords[i - 1], route.coords[i], min(1.0, max(0.0, t)))


def _time_scale(route: Route) -> float:
    return route.duration_s / route.vertex_time_s[-1] if route.vertex_time_s[-1] > 0 else 1.0


def _rounded(pt: LonLat) -> LonLat:
    return (round(pt[0], 5), round(pt[1], 5))


def stop_locations(route: Route, stops: list[Stop]) -> list[tuple[Stop, LonLat, float]]:
    """Each stop with its position and its distance from the origin in miles."""
    scale = _time_scale(route)
    out = []
    for stop in stops:
        raw = stop.drive_s / scale
        i = min(max(1, bisect.bisect_left(route.vertex_time_s, raw)), len(route.coords) - 1)
        span = route.vertex_time_s[i] - route.vertex_time_s[i - 1]
        t = (raw - route.vertex_time_s[i - 1]) / span if span > 0 else 0.0
        mile = lerp(route.vertex_mi[i - 1], route.vertex_mi[i], min(1.0, max(0.0, t)))
        out.append((stop, _rounded(drive_time_point(route, raw)), round(mile, 1)))
    return out
