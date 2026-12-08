"""Place search for the origin/destination inputs.

OpenRouteService autocomplete when a key is configured, otherwise Photon (OSM, no key).
Results are cached for a day: place names do not move.
"""
from __future__ import annotations

import hashlib

import httpx
from django.conf import settings
from django.core.cache import cache

ORS_AUTOCOMPLETE = "https://api.openrouteservice.org/geocode/autocomplete"
PHOTON = "https://photon.komoot.io/api/"
CACHE_TTL_S = 24 * 3600
LIMIT = 6


class GeocodeError(Exception):
    pass


def search(query: str) -> list[dict]:
    query = query.strip()
    if len(query) < 2:
        return []
    key = "geo:" + hashlib.sha1(query.lower().encode()).hexdigest()
    hit = cache.get(key)
    if hit is not None:
        return hit
    try:
        results = _ors(query) if settings.ORS_API_KEY else _photon(query)
    except httpx.HTTPError as exc:
        raise GeocodeError(f"Place search unavailable: {exc}") from exc
    cache.set(key, results, CACHE_TTL_S)
    return results


def _ors(query: str) -> list[dict]:
    params = {"api_key": settings.ORS_API_KEY, "text": query, "size": LIMIT, "boundary.country": "US,CA,MX"}
    with httpx.Client(timeout=settings.HTTP_TIMEOUT_S) as client:
        resp = client.get(ORS_AUTOCOMPLETE, params=params)
    resp.raise_for_status()
    return [
        {"label": f["properties"]["label"], "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1]}
        for f in resp.json().get("features", [])
    ]


def _photon(query: str) -> list[dict]:
    # Bias to North America, where the truck rules and the routing data make sense.
    params = {"q": query, "limit": LIMIT, "lang": "en", "bbox": "-170,14,-50,72"}
    with httpx.Client(timeout=settings.HTTP_TIMEOUT_S, headers={"User-Agent": "weather-truck-routing/1.0"}) as client:
        resp = client.get(PHOTON, params=params)
    resp.raise_for_status()
    out = []
    for f in resp.json().get("features", []):
        p = f["properties"]
        parts = [p.get("name"), p.get("city") if p.get("city") != p.get("name") else None, p.get("state"), p.get("countrycode")]
        out.append(
            {
                "label": ", ".join(x for x in parts if x),
                "lon": f["geometry"]["coordinates"][0],
                "lat": f["geometry"]["coordinates"][1],
            }
        )
    return out
