"""Trip planning: routes -> checkpoints -> weather -> risk -> summaries -> recommendation."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from .geo import LonLat
from .heatmap import corridor_points
from .recommend import Candidate, Summary, eliminate, recommend, summarize
from .risk import Level, assess
from .routing import Route, plan_routes
from .sampling import Checkpoint, Stop, hos_stops, sample_checkpoints, stop_locations, timeline
from .weather import Forecast, get_forecasts

DELAY_OPTIONS_H = range(1, 25)


@dataclass
class EvaluatedRoute:
    id: str
    route: Route
    stops: list[Stop]
    checkpoints: list[Checkpoint]
    forecasts: list[Forecast]
    levels: list[Level | None]
    summary: Summary

    @property
    def total_s(self) -> float:
        return self.route.duration_s + sum(s.duration_s for s in self.stops)


def plan_trip(
    origin: LonLat,
    destination: LonLat,
    departure: datetime,
    load_lb: float,
    interval_mi: int,
    hours_of_service: bool = True,
) -> dict:
    routes = plan_routes(origin, destination, load_lb)

    per_route = []
    for route in routes:
        stops = hos_stops(route.duration_s) if hours_of_service else []
        per_route.append((route, stops, sample_checkpoints(route, departure, interval_mi, stops)))

    # One batched weather lookup for every checkpoint on every route.
    all_points = [cp.point for _, _, cps in per_route for cp in cps]
    all_forecasts = iter(get_forecasts(all_points))

    evaluated: list[EvaluatedRoute] = []
    for i, (route, stops, cps) in enumerate(per_route):
        forecasts = [next(all_forecasts) for _ in cps]
        levels = _levels(cps, forecasts, load_lb, shift=timedelta(0))
        evaluated.append(
            EvaluatedRoute(
                id=f"r{i}",
                route=route,
                stops=stops,
                checkpoints=cps,
                forecasts=forecasts,
                levels=levels,
                summary=summarize([cp.mile for cp in cps], levels),
            )
        )

    best, rationale = recommend([Candidate(e.id, e.route.label, e.summary, e.total_s) for e in evaluated])
    best_eval = next(e for e in evaluated if e.id == best.id)

    return {
        "departure": departure.isoformat(),
        "load_lb": load_lb,
        "interval_mi": interval_mi,
        "hours_of_service": hours_of_service,
        "provider": routes[0].provider.split("+")[0],
        "recommended_id": best.id,
        "rationale": rationale,
        "delay_suggestion": _delay_suggestion(evaluated, best_eval, load_lb),
        "routes": [_serialize(e, departure, load_lb) for e in evaluated],
        "corridor": [list(p) for p in corridor_points(routes)],
    }


def _levels(
    cps: list[Checkpoint], forecasts: list[Forecast], load_lb: float, shift: timedelta
) -> list[Level | None]:
    out = []
    for cp, fc in zip(cps, forecasts):
        sample = fc.at(cp.eta + shift)
        out.append(None if sample is None else assess(sample.wind_mph, sample.rain_in_hr, sample.snow_in_hr, load_lb).level)
    return out


def _delay_suggestion(evaluated: list[EvaluatedRoute], best: EvaluatedRoute, load_lb: float) -> dict | None:
    """If even the best route has Severe/No-Travel miles, find the earliest later departure that has none.

    Forecasts are already in memory, so trying 24 delays costs no extra API calls.
    """
    if best.summary.severe_plus_mi == 0:
        return None
    for hours in DELAY_OPTIONS_H:
        shift = timedelta(hours=hours)
        options = []
        for e in evaluated:
            levels = _levels(e.checkpoints, e.forecasts, load_lb, shift)
            if any(lvl is None for lvl in levels):
                continue  # beyond the forecast horizon: cannot vouch for it
            summary = summarize([cp.mile for cp in e.checkpoints], levels)
            if summary.severe_plus_mi == 0:
                options.append((Candidate(e.id, e.route.label, summary, e.total_s), e))
        if options:
            winner, _ = eliminate([c for c, _ in options])
            e = next(e for c, e in options if c is winner)
            summary = winner.summary
            return {
                "delay_hours": hours,
                "route_id": e.id,
                "route_label": e.route.label,
                "high_mi": summary.high_mi,
                "message": f"Leaving {hours} h later clears all Severe and No-Travel miles on {e.route.label}.",
            }
    return {
        "delay_hours": None,
        "message": "No departure in the next 24 h avoids Severe conditions on any route.",
    }


def _serialize(e: EvaluatedRoute, departure: datetime, load_lb: float) -> dict:
    coords, times = timeline(e.route, e.stops)
    checkpoints = []
    for cp, fc, level in zip(e.checkpoints, e.forecasts, e.levels):
        sample = fc.at(cp.eta)
        assessment = assess(sample.wind_mph, sample.rain_in_hr, sample.snow_in_hr, load_lb) if sample else None
        checkpoints.append(
            {
                "index": cp.index,
                "mile": round(cp.mile, 1),
                "lon": round(cp.point[0], 5),
                "lat": round(cp.point[1], 5),
                "eta": cp.eta.isoformat(),
                "drive_hours": round(cp.drive_s / 3600, 2),
                "wind_mph": round(sample.wind_mph, 1) if sample else None,
                "gust_mph": round(sample.gust_mph, 1) if sample else None,
                "rain_in_hr": round(sample.rain_in_hr, 3) if sample else None,
                "snow_in_hr": round(sample.snow_in_hr, 3) if sample else None,
                "level": int(level) if level is not None else None,
                "reasons": assessment.reasons if assessment else ["No forecast available for this time"],
            }
        )
    s = e.summary
    return {
        "id": e.id,
        "label": e.route.label,
        "provider": e.route.provider,
        "distance_mi": round(e.route.distance_mi, 1),
        "drive_s": round(e.route.duration_s),
        "total_s": round(e.total_s),
        "arrival": (departure + timedelta(seconds=e.total_s)).isoformat(),
        "geometry": coords,
        "times": times,
        "stops": [
            {
                "kind": stop.kind,
                "mile": mile,
                "lon": pt[0],
                "lat": pt[1],
                "start": (departure + timedelta(seconds=stop.start_offset_s)).isoformat(),
                "duration_s": stop.duration_s,
            }
            for stop, pt, mile in stop_locations(e.route, e.stops)
        ],
        "checkpoints": checkpoints,
        "summary": {
            "miles_by_level": {str(k): v for k, v in s.miles_by_level.items()},
            "severe_plus_mi": round(s.severe_plus_mi, 1),
            "high_mi": s.high_mi,
            "no_travel_mi": s.no_travel_mi,
            "unknown_mi": s.unknown_mi,
            "avg_risk": s.avg_risk,
            "max_level": s.max_level,
        },
    }
