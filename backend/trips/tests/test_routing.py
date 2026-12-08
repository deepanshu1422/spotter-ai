import httpx
import pytest
import respx

from trips.services import routing
from trips.services.routing import Route, RoutingError, _distinct, plan_routes


def line(points, hours):
    route = Route(coords=points, vertex_time_s=[0.0] * len(points), distance_mi=0, duration_s=hours * 3600, provider="t")
    route.vertex_time_s = [hours * 3600 * m / route.vertex_mi[-1] for m in route.vertex_mi]
    route.distance_mi = route.vertex_mi[-1]
    return route


def test_distinct_drops_duplicates_and_slow_detours():
    a = line([(-100, 40), (-99, 40), (-98, 40)], 5)
    a_copy = line([(-100, 40), (-99, 40.001), (-98, 40)], 5.1)
    b = line([(-100, 40), (-99, 41), (-98, 40)], 6)
    absurd = line([(-100, 40), (-99, 43), (-98, 40)], 10)
    kept = _distinct([b, a_copy, a, absurd])
    assert kept == [a, b]


def osrm_payload(routes):
    return {
        "code": "Ok",
        "routes": [
            {
                "distance": 1609.344 * 70,
                "duration": dur,
                "geometry": {"type": "LineString", "coordinates": coords},
                "legs": [{"annotation": {"duration": [dur / (len(coords) - 1)] * (len(coords) - 1)}}],
            }
            for coords, dur in routes
        ],
    }


@respx.mock
def test_plan_routes_tops_up_with_detours(settings):
    settings.ORS_API_KEY = ""
    direct = [[-100, 40], [-99, 40], [-98, 40]]
    calls = []

    def handler(request):
        calls.append(request.url.path)
        n_waypoints = request.url.path.count(";") + 1
        if n_waypoints == 2:
            return httpx.Response(200, json=osrm_payload([(direct, 3600)]))
        via = [float(x) for x in request.url.path.split("/")[-1].split(";")[1].split(",")]
        return httpx.Response(200, json=osrm_payload([([[-100, 40], via, [-98, 40]], 4000)]))

    respx.get(url__startswith="https://router.project-osrm.org").mock(side_effect=handler)
    respx.get(routing.PHOTON_REVERSE_URL).mock(return_value=httpx.Response(200, json={"features": []}))
    routes = plan_routes((-100, 40), (-98, 40), 30_000)
    assert len(routes) == 3
    assert [r.label for r in routes] == ["Route A", "Route B", "Route C"]
    assert routes[0].duration_s == 3600
    assert len(calls) == 1 + len(routing.DETOUR_OFFSETS)  # direct + every detour attempt


@respx.mock
def test_same_origin_destination_rejected(settings):
    with pytest.raises(RoutingError):
        plan_routes((-100, 40), (-100, 40), 0)


@respx.mock
def test_ors_request_carries_truck_weight(settings):
    settings.ORS_API_KEY = "k"
    feature = {
        "geometry": {"coordinates": [[-100, 40], [-99, 40], [-98, 40]]},
        "properties": {
            "summary": {"distance": 170_000, "duration": 7200},
            "segments": [{"steps": [{"way_points": [0, 2], "duration": 7200}]}],
        },
    }
    route = respx.post(routing.ORS_URL).mock(return_value=httpx.Response(200, json={"features": [feature]}))
    routes = routing._ors_routes([(-100, 40), (-98, 40)], 44_000, alternatives=False)
    body = route.calls[0].request.content
    assert b'"vehicle_type":"hgv"' in body.replace(b" ", b"")
    assert b'"weight":20.0' in body.replace(b" ", b"")
    assert routes[0].vertex_time_s[-1] == pytest.approx(7200)
    assert routes[0].vertex_time_s[1] == pytest.approx(3600, rel=0.01)


def test_backtracking_detour_is_dropped():
    clean = line([(-100, 40), (-99, 40), (-98, 40)], 5)
    spur = line([(-100, 40), (-99.5, 40.5), (-99.5, 41.0), (-99.5, 40.5), (-98, 40)], 5.5)
    spur.provider = "osrm-car+via"
    assert routing._backtrack_share(spur) > routing.MAX_BACKTRACK
    assert _distinct([clean, spur]) == [clean]


@respx.mock
def test_ors_rate_limit_falls_back_to_osrm(settings):
    settings.ORS_API_KEY = "k"
    respx.post(routing.ORS_URL).mock(return_value=httpx.Response(429, json={}))
    respx.get(url__startswith="https://router.project-osrm.org").mock(
        return_value=httpx.Response(200, json=osrm_payload([([[-100, 40], [-99, 40], [-98, 40]], 3600)]))
    )
    routes = routing._fetch([(-100, 40), (-98, 40)], 30_000, alternatives=False)
    assert routes[0].provider == "osrm-car"


@respx.mock
def test_plan_routes_is_cached(settings):
    settings.ORS_API_KEY = ""
    from django.core.cache import cache

    cache.clear()
    calls = respx.get(url__startswith="https://router.project-osrm.org").mock(
        return_value=httpx.Response(200, json=osrm_payload([([[-90, 35], [-89, 35], [-88, 35]], 3600)]))
    )
    respx.get(routing.PHOTON_REVERSE_URL).mock(return_value=httpx.Response(200, json={"features": []}))
    plan_routes((-90, 35), (-88, 35), 30_000)
    first = calls.call_count
    plan_routes((-90, 35), (-88, 35), 30_000)
    assert calls.call_count == first


@respx.mock
def test_detour_waypoint_snaps_to_nearest_town(settings):
    from django.core.cache import cache

    cache.clear()
    respx.get(routing.PHOTON_REVERSE_URL).mock(
        return_value=httpx.Response(200, json={"features": [{"geometry": {"coordinates": [-116.12, 45.93]}}]})
    )
    assert routing._nearest_town((-115.39, 45.53)) == (-116.12, 45.93)
