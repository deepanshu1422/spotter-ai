"""Route generation.

Primary provider: OpenRouteService `driving-hgv` (truck profile, honours the load weight).
Fallback: public OSRM demo server (car profile) when no ORS key is configured.

Neither provider reliably returns three alternatives for long trips (ORS only computes
alternatives under ~100 km; OSRM usually returns one or two), so `plan_routes` tops the list
up with *detour* routes forced through a waypoint offset sideways from the trip midpoint, then
drops near-duplicates. The result is always up to three genuinely different corridors.
"""
from __future__ import annotations

import copy
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

import httpx
from django.conf import settings
from django.core.cache import cache

from .geo import METERS_PER_MILE, LonLat, cumulative_miles, haversine_mi, local_vector_mi, offset_point

log = logging.getLogger(__name__)

# api.openrouteservice.org was retired on 2026-11-24 (HTTP 410); HeiGIT serves ORS from api.heigit.org.
ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-hgv/geojson"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving/{coords}"
PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse"
TOWN_SEARCH_RADIUS_KM = 80

TARGET_ROUTES = 3
ORS_ALTERNATIVES_MAX_MI = 60  # ORS public API refuses alternative_routes beyond ~100 km.
DUPLICATE_OVERLAP = 0.80  # Routes sharing more than this share of their cells are "the same".
MAX_DETOUR_FACTOR = 1.6  # Ignore detours more than 60% slower than the fastest route.
DETOUR_OFFSETS = (0.18, -0.18, 0.32, -0.32, 0.25, -0.25)  # Sideways offset as a fraction of trip length.
MAX_BACKTRACK = 0.012  # Drop detours that double back on themselves (a spur into the waypoint and out).
LB_PER_TONNE = 2204.62
ORS_SNAP_RADIUS_M = 10_000
DETOUR_PARALLEL = 2  # the public OSRM demo drops bursts; 2 at a time is reliable
DETOUR_PARALLEL_ORS = 3  # ORS allows 40 requests/min on the free key


class RoutingError(Exception):
    pass


class RoutingRateLimited(RoutingError):
    pass


@dataclass
class Route:
    """A drivable polyline with the provider's travel time at every vertex."""

    coords: list[LonLat]
    vertex_time_s: list[float]  # cumulative driving seconds at each vertex
    distance_mi: float
    duration_s: float
    provider: str
    label: str = ""
    vertex_mi: list[float] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not self.vertex_mi:
            self.vertex_mi = cumulative_miles(self.coords)


# --------------------------------------------------------------------------- providers


def _client() -> httpx.Client:
    return httpx.Client(timeout=settings.HTTP_TIMEOUT_S, headers={"User-Agent": "weather-truck-routing/1.0"})


def _ors_routes(waypoints: list[LonLat], load_lb: float, alternatives: bool) -> list[Route]:
    body: dict = {
        "coordinates": [list(p) for p in waypoints],
        # Snap up to 10 km: geocoded endpoints and detour waypoints often sit off the road network
        # (ORS's default 350 m rejects a waypoint dropped in a field).
        "radiuses": [ORS_SNAP_RADIUS_M] * len(waypoints),
        "instructions": True,
        "units": "m",
        "options": {
            "vehicle_type": "hgv",
            "profile_params": {"restrictions": {"weight": round(load_lb / LB_PER_TONNE, 1)}},
        },
    }
    if alternatives:
        body["alternative_routes"] = {"target_count": TARGET_ROUTES, "share_factor": 0.6, "weight_factor": 1.6}
    with _client() as client:
        resp = client.post(ORS_URL, json=body, headers={"Authorization": settings.ORS_API_KEY})
    if resp.status_code == 429:
        raise RoutingRateLimited("OpenRouteService rate limit reached")
    if resp.status_code != 200:
        raise RoutingError(_ors_error(resp))
    return [_ors_feature_to_route(f) for f in resp.json()["features"]]


def _ors_error(resp: httpx.Response) -> str:
    try:
        return f"OpenRouteService: {resp.json()['error']['message']}"
    except Exception:  # noqa: BLE001 - provider error bodies are not guaranteed JSON
        return f"OpenRouteService returned HTTP {resp.status_code}"


def _ors_feature_to_route(feature: dict) -> Route:
    coords = [(c[0], c[1]) for c in feature["geometry"]["coordinates"]]
    segment_mi = [0.0] + [haversine_mi(a, b) for a, b in zip(coords, coords[1:])]
    seconds_per_edge = [0.0] * len(coords)
    # Spread each instruction step's duration over its edges in proportion to edge length.
    for segment in feature["properties"]["segments"]:
        for step in segment.get("steps", []):
            start, end = step["way_points"]
            length = sum(segment_mi[start + 1 : end + 1])
            for i in range(start + 1, end + 1):
                share = segment_mi[i] / length if length > 0 else 1 / max(1, end - start)
                seconds_per_edge[i] += step["duration"] * share
    summary = feature["properties"]["summary"]
    return Route(
        coords=coords,
        vertex_time_s=_cumsum(seconds_per_edge),
        distance_mi=summary["distance"] / METERS_PER_MILE,
        duration_s=summary["duration"],
        provider="openrouteservice-hgv",
    )


def _osrm_routes(waypoints: list[LonLat], alternatives: bool) -> list[Route]:
    coords = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in waypoints)
    params = {
        "alternatives": str(TARGET_ROUTES) if alternatives else "false",
        "overview": "full",
        "geometries": "geojson",
        "annotations": "duration",
    }
    with _client() as client:
        resp = client.get(OSRM_URL.format(coords=coords), params=params)
    data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    if resp.status_code != 200 or data.get("code") != "Ok":
        raise RoutingError(f"OSRM: {data.get('message') or data.get('code') or resp.status_code}")
    routes = []
    for r in data["routes"]:
        edge_s = [0.0]
        for leg in r["legs"]:
            edge_s.extend(leg["annotation"]["duration"])
        line = [(c[0], c[1]) for c in r["geometry"]["coordinates"]]
        # Multi-leg OSRM geometries repeat no vertices, but annotations are per leg; pad defensively.
        edge_s = (edge_s + [0.0] * len(line))[: len(line)]
        routes.append(
            Route(
                coords=line,
                vertex_time_s=_cumsum(edge_s),
                distance_mi=r["distance"] / METERS_PER_MILE,
                duration_s=r["duration"],
                provider="osrm-car",
            )
        )
    return routes


def _fetch(waypoints: list[LonLat], load_lb: float, alternatives: bool) -> list[Route]:
    if settings.ORS_API_KEY:
        try:
            return _ors_routes(waypoints, load_lb, alternatives)
        except RoutingRateLimited:
            # Free ORS key allows 40 requests/min. Rather than drop a route, use OSRM for this one;
            # its provider tag says so and the UI labels it.
            log.warning("ORS rate limited; falling back to OSRM for %d waypoints", len(waypoints))
    return _osrm_routes(waypoints, alternatives)


# --------------------------------------------------------------------------- planning


ROUTE_CACHE_TTL_S = 30 * 60


def plan_routes(origin: LonLat, destination: LonLat, load_lb: float) -> list[Route]:
    """Return up to three distinct routes, fastest first (cached: road networks don't change by the minute)."""
    # Weight only matters to ORS via whole tonnes, so bucket by tonne.
    key = "routes:{:.4f},{:.4f}:{:.4f},{:.4f}:{}:{}".format(
        *origin, *destination, round(load_lb / LB_PER_TONNE), bool(settings.ORS_API_KEY)
    )
    cached = cache.get(key)
    if cached is not None:
        return copy.deepcopy(cached)
    routes = _plan_routes(origin, destination, load_lb)
    cache.set(key, routes, ROUTE_CACHE_TTL_S)
    return copy.deepcopy(routes)


def _plan_routes(origin: LonLat, destination: LonLat, load_lb: float) -> list[Route]:
    straight_mi = haversine_mi(origin, destination)
    if straight_mi < 0.5:
        raise RoutingError("Origin and destination are the same place.")

    want_native_alts = not settings.ORS_API_KEY or straight_mi <= ORS_ALTERNATIVES_MAX_MI
    routes = _fetch([origin, destination], load_lb, alternatives=want_native_alts)
    if not routes:
        raise RoutingError("No drivable route found between these points.")

    candidates = list(routes)
    if len(_distinct(candidates)) < TARGET_ROUTES:
        candidates.extend(_detour_routes(origin, destination, load_lb))

    chosen = _distinct(candidates)[:TARGET_ROUTES]
    if len(chosen) < TARGET_ROUTES:
        # Sparse road networks: rather than show one route, accept detours that double back a little.
        chosen = _distinct(candidates, max_backtrack=1.0)[:TARGET_ROUTES]
    for i, route in enumerate(chosen):
        route.label = f"Route {chr(ord('A') + i)}"
    return chosen


def _detour_routes(origin: LonLat, destination: LonLat, load_lb: float) -> list[Route]:
    """Routes forced through waypoints offset perpendicular to the trip at its midpoint."""
    east, north = local_vector_mi(origin, destination)
    length = (east**2 + north**2) ** 0.5
    perp = (-north / length, east / length)  # unit vector, left of travel direction
    mid = ((origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2)
    raw = [offset_point(mid, perp[0] * f * length, perp[1] * f * length) for f in DETOUR_OFFSETS]

    def one(point: LonLat) -> Route | None:
        # A waypoint dropped in open country routes up a dead-end side road and back (a spur), or
        # fails to snap at all. Steering through the nearest town keeps detours on real highways.
        via = _nearest_town(point) or point
        for attempt in range(2):
            try:
                route = _fetch([origin, via, destination], load_lb, alternatives=False)[0]
            except httpx.TimeoutException as exc:
                log.info("detour via %s timed out (attempt %d): %s", via, attempt + 1, exc)
                continue
            except (RoutingError, httpx.HTTPError) as exc:  # e.g. waypoint not routable: skip it
                log.info("detour via %s skipped: %s", via, exc)
                return None
            route.provider += "+via"
            return route
        return None

    with ThreadPoolExecutor(max_workers=DETOUR_PARALLEL_ORS if settings.ORS_API_KEY else DETOUR_PARALLEL) as pool:
        return [r for r in pool.map(one, raw) if r is not None]


def _nearest_town(point: LonLat) -> LonLat | None:
    """Nearest town/city/village to a point (Photon, OSM data, no key); None if none nearby."""
    key = f"town:{point[0]:.2f},{point[1]:.2f}"
    hit = cache.get(key)
    if hit is not None:
        return tuple(hit) if hit else None
    params = [
        ("lon", f"{point[0]:.5f}"),
        ("lat", f"{point[1]:.5f}"),
        ("limit", "1"),
        ("radius", str(TOWN_SEARCH_RADIUS_KM)),
        ("osm_tag", "place:city"),
        ("osm_tag", "place:town"),
        ("osm_tag", "place:village"),
    ]
    try:
        with _client() as client:
            resp = client.get(PHOTON_REVERSE_URL, params=params)
        features = resp.json().get("features", []) if resp.status_code == 200 else []
    except (httpx.HTTPError, ValueError):
        return None  # not cached: try again next time
    town = tuple(features[0]["geometry"]["coordinates"][:2]) if features else None
    cache.set(key, list(town) if town else [], ROUTE_CACHE_TTL_S)
    return town


def _distinct(routes: list[Route], max_backtrack: float = MAX_BACKTRACK) -> list[Route]:
    """Fastest-first list with near-duplicates and absurd detours removed."""
    ordered = sorted(routes, key=lambda r: r.duration_s)
    fastest = ordered[0].duration_s
    kept: list[tuple[Route, set]] = []
    for route in ordered:
        if route.duration_s > fastest * MAX_DETOUR_FACTOR:
            continue
        if route.provider.endswith("+via") and _backtrack_share(route) > max_backtrack:
            continue
        cells = _cells(route)
        if all(_overlap(cells, other) < DUPLICATE_OVERLAP for _, other in kept):
            kept.append((route, cells))
    return [r for r, _ in kept]


def _cells(route: Route, cell_deg: float = 0.05) -> set[tuple[int, int]]:
    """Grid cells (~3-5 km) the route passes through, densified so long edges are not skipped."""
    cells = set()
    for (lon1, lat1), (lon2, lat2) in zip(route.coords, route.coords[1:]):
        steps = max(1, int(max(abs(lon2 - lon1), abs(lat2 - lat1)) / cell_deg))
        for k in range(steps + 1):
            t = k / steps
            cells.add((int((lon1 + (lon2 - lon1) * t) / cell_deg), int((lat1 + (lat2 - lat1) * t) / cell_deg)))
    return cells


def _backtrack_share(route: Route, cell_deg: float = 0.02) -> float:
    """Share of the route's grid cells that it enters twice: ~0 for a clean drive, high for a spur."""
    seq = []
    for lon, lat in route.coords:
        cell = (int(lon / cell_deg), int(lat / cell_deg))
        if not seq or seq[-1] != cell:
            seq.append(cell)
    if not seq:
        return 0.0
    return 1 - len(set(seq)) / len(seq)


def _overlap(a: set, b: set) -> float:
    return len(a & b) / max(1, min(len(a), len(b)))


def _cumsum(values: list[float]) -> list[float]:
    out, total = [], 0.0
    for v in values:
        total += v
        out.append(total)
    return out
