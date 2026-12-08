"""Small spherical-geometry helpers. Coordinates are (lon, lat) everywhere, like GeoJSON."""
import math

EARTH_RADIUS_MI = 3958.7613
METERS_PER_MILE = 1609.344

LonLat = tuple[float, float]


def haversine_mi(a: LonLat, b: LonLat) -> float:
    lon1, lat1 = map(math.radians, a)
    lon2, lat2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def cumulative_miles(coords: list[LonLat]) -> list[float]:
    out = [0.0]
    for prev, cur in zip(coords, coords[1:]):
        out.append(out[-1] + haversine_mi(prev, cur))
    return out


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_point(a: LonLat, b: LonLat, t: float) -> LonLat:
    return (lerp(a[0], b[0], t), lerp(a[1], b[1], t))


def offset_point(origin: LonLat, east_mi: float, north_mi: float) -> LonLat:
    """Move a point by a local east/north offset (equirectangular; fine for < a few hundred miles)."""
    lon, lat = origin
    dlat = north_mi / EARTH_RADIUS_MI
    dlon = east_mi / (EARTH_RADIUS_MI * max(0.01, math.cos(math.radians(lat))))
    return (lon + math.degrees(dlon), lat + math.degrees(dlat))


def local_vector_mi(a: LonLat, b: LonLat) -> tuple[float, float]:
    """East/north miles from a to b in a local flat projection centred on a."""
    mean_lat = math.radians((a[1] + b[1]) / 2)
    east = math.radians(b[0] - a[0]) * EARTH_RADIUS_MI * math.cos(mean_lat)
    north = math.radians(b[1] - a[1]) * EARTH_RADIUS_MI
    return east, north
