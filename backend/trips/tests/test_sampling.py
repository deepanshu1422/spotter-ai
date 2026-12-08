from datetime import UTC, datetime, timedelta

import pytest

from trips.services.routing import Route
from trips.services.sampling import (
    HOS_BREAK_S,
    HOS_RESET_S,
    hos_stops,
    sample_checkpoints,
    timeline,
    wall_offset_s,
)

DEP = datetime(2026, 1, 1, 6, tzinfo=UTC)


def straight_route(miles: float, mph: float) -> Route:
    """Due-north line; 1 degree of latitude ≈ 69.09 miles."""
    n = 200
    deg = miles / 69.093
    coords = [(-100.0, 40.0 + deg * i / n) for i in range(n + 1)]
    route = Route(coords=coords, vertex_time_s=[0.0] * (n + 1), distance_mi=miles, duration_s=0, provider="test")
    route.vertex_time_s = [m / mph * 3600 for m in route.vertex_mi]
    route.duration_s = route.vertex_time_s[-1]
    return route


@pytest.mark.parametrize("interval,expected", [(10, 11), (25, 5), (50, 3)])
def test_checkpoint_count_includes_destination(interval, expected):
    cps = sample_checkpoints(straight_route(100, 50), DEP, interval, [])
    assert len(cps) == expected
    assert cps[0].mile == 0
    assert cps[-1].mile == pytest.approx(100, abs=0.2)


def test_eta_follows_speed():
    cps = sample_checkpoints(straight_route(100, 50), DEP, 25, [])
    assert cps[1].eta == pytest.approx(DEP + timedelta(minutes=30), abs=timedelta(seconds=30))
    assert all(a.eta < b.eta for a, b in zip(cps, cps[1:]))


def test_hos_schedule_for_long_drive():
    stops = hos_stops(20 * 3600)
    assert [s.kind for s in stops] == ["break", "rest", "break"]
    assert stops[1].drive_s == 11 * 3600
    assert stops[2].drive_s == 19 * 3600


def test_no_stops_for_short_drive():
    assert hos_stops(8 * 3600) == []  # break only needed if driving continues past 8 h


def test_wall_time_includes_stops():
    stops = hos_stops(20 * 3600)
    assert wall_offset_s(12 * 3600, stops) == 12 * 3600 + HOS_BREAK_S + HOS_RESET_S


def test_checkpoint_after_rest_is_shifted():
    route = straight_route(1000, 50)  # 20 h of driving
    stops = hos_stops(route.duration_s)
    cps = sample_checkpoints(route, DEP, 50, stops)
    mile_600 = next(c for c in cps if c.mile == 600)  # 12 h of driving
    assert mile_600.eta == pytest.approx(DEP + timedelta(hours=12 + 0.5 + 10), abs=timedelta(minutes=1))


def test_timeline_is_monotonic_and_parks_at_stops():
    route = straight_route(1000, 50)
    stops = hos_stops(route.duration_s)
    coords, times = timeline(route, stops)
    assert all(b >= a for a, b in zip(times, times[1:]))
    # Each stop is a pair of identical points spanning the stop duration.
    gaps = [(t2 - t1, c1 == c2) for (c1, t1), (c2, t2) in zip(zip(coords, times), zip(coords[1:], times[1:]))]
    assert (HOS_RESET_S, True) in gaps
