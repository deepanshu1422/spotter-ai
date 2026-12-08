import logging

import httpx
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response

from .serializers import HeatmapRequestSerializer, PlanRequestSerializer
from .services import geocode
from .services.heatmap import build_heatmap
from .services.planner import plan_trip
from .services.routing import RoutingError
from .services.weather import WeatherError, WeatherRateLimited

log = logging.getLogger(__name__)


def _rate_limited(exc: Exception) -> Response:
    log.info("weather rate limited: %s", exc)
    resp = Response({"error": str(exc), "retry_after": 30}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    resp["Retry-After"] = "30"
    return resp


def _upstream_error(exc: Exception) -> Response:
    log.warning("upstream failure: %s", exc)
    return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
def health(_request: Request) -> Response:
    return Response({"ok": True})


@api_view(["GET"])
def geocode_view(request: Request) -> Response:
    try:
        return Response({"results": geocode.search(request.query_params.get("q", ""))})
    except geocode.GeocodeError as exc:
        return _upstream_error(exc)


@api_view(["POST"])
def plan_view(request: Request) -> Response:
    body = PlanRequestSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    d = body.validated_data
    try:
        result = plan_trip(
            origin=(d["origin"]["lon"], d["origin"]["lat"]),
            destination=(d["destination"]["lon"], d["destination"]["lat"]),
            departure=d["departure"],
            load_lb=d["load_lb"],
            interval_mi=int(d["interval_mi"]),
            hours_of_service=d["hours_of_service"],
        )
    except RoutingError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    except WeatherRateLimited as exc:
        return _rate_limited(exc)
    except (WeatherError, httpx.HTTPError) as exc:
        return _upstream_error(exc)
    return Response(result)


@api_view(["POST"])
def heatmap_view(request: Request) -> Response:
    body = HeatmapRequestSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    d = body.validated_data
    try:
        result = build_heatmap([(p[0], p[1]) for p in d["points"]], d["departure"], d["load_lb"])
    except WeatherRateLimited as exc:
        return _rate_limited(exc)
    except (WeatherError, httpx.HTTPError) as exc:
        return _upstream_error(exc)
    return Response(result)
