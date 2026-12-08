"""Route summaries and the recommendation.

Miles per level: the stretch between two consecutive checkpoints takes the *worse* of its two
end levels (a conservative reading: if either end is Severe, assume the stretch is). If either
end has no forecast (beyond the horizon), the stretch counts as unknown and is left out of the
averages.

Ranking follows the assessment's order of preference, compared lexicographically:

    1. fewest Severe miles  (No Travel counts as Severe-or-worse, and No Travel miles are
                             compared first: 10 No-Travel miles must never beat 50 Severe ones)
    2. fewest High miles
    3. lowest average risk  (distance-weighted level, compared in 0.1 steps so a 0.01 difference
                             does not override a large time saving)
    4. shortest travel time
"""
from __future__ import annotations

from dataclasses import dataclass

from .risk import Level

AVG_RISK_STEP = 0.1
MILES_STEP = 0.5  # ignore sub-half-mile differences (rounding noise between providers)


@dataclass(frozen=True)
class Summary:
    miles_by_level: dict[int, float]  # Level value -> miles
    unknown_mi: float
    avg_risk: float | None
    max_level: int | None

    @property
    def no_travel_mi(self) -> float:
        return self.miles_by_level[Level.NO_TRAVEL]

    @property
    def severe_plus_mi(self) -> float:
        return self.miles_by_level[Level.SEVERE] + self.miles_by_level[Level.NO_TRAVEL]

    @property
    def high_mi(self) -> float:
        return self.miles_by_level[Level.HIGH]


def summarize(checkpoint_miles: list[float], levels: list[Level | None]) -> Summary:
    by_level = {lvl.value: 0.0 for lvl in Level}
    unknown = 0.0
    for i in range(len(checkpoint_miles) - 1):
        length = checkpoint_miles[i + 1] - checkpoint_miles[i]
        a, b = levels[i], levels[i + 1]
        if a is None or b is None:
            unknown += length
        else:
            by_level[max(a, b)] += length
    known = sum(by_level.values())
    avg = sum(lvl * mi for lvl, mi in by_level.items()) / known if known > 0 else None
    seen = [lvl for lvl in levels if lvl is not None]
    return Summary(
        miles_by_level={k: round(v, 1) for k, v in by_level.items()},
        unknown_mi=round(unknown, 1),
        avg_risk=round(avg, 2) if avg is not None else None,
        max_level=int(max(seen)) if seen else None,
    )


def rank_key(summary: Summary, duration_s: float) -> tuple:
    def miles(v: float) -> float:
        return round(v / MILES_STEP)

    avg = summary.avg_risk if summary.avg_risk is not None else float(Level.NO_TRAVEL)
    return (
        miles(summary.no_travel_mi),
        miles(summary.severe_plus_mi),
        miles(summary.high_mi),
        round(avg / AVG_RISK_STEP),
        duration_s,
    )


@dataclass(frozen=True)
class Candidate:
    id: str
    label: str
    summary: Summary
    duration_s: float


def recommend(candidates: list[Candidate]) -> tuple[Candidate, str]:
    """Pick the best route and explain the decisive reason in one sentence."""
    ranked = sorted(candidates, key=lambda c: rank_key(c.summary, c.duration_s))
    best = ranked[0]
    fastest = min(candidates, key=lambda c: c.duration_s)
    time_note = (
        "It is also the fastest option."
        if best is fastest
        else f"It takes {_fmt_duration(best.duration_s - fastest.duration_s)} longer than {fastest.label}."
    )
    if len(ranked) == 1:
        return best, f"Only one route is available. {time_note}"

    runner = ranked[1]
    b, r = best.summary, runner.summary
    key_b, key_r = rank_key(b, best.duration_s), rank_key(r, runner.duration_s)
    decisive = next((i for i, (x, y) in enumerate(zip(key_b, key_r)) if x != y), 4)
    reason = {
        0: f"Least No-Travel exposure: {b.no_travel_mi:.0f} mi vs {r.no_travel_mi:.0f} mi on {runner.label}.",
        1: f"Fewest Severe miles: {b.severe_plus_mi:.0f} mi vs {r.severe_plus_mi:.0f} mi on {runner.label}.",
        2: f"Severe exposure ties, and it has the fewest High-risk miles: {b.high_mi:.0f} mi vs "
        f"{r.high_mi:.0f} mi on {runner.label}.",
        3: f"Severe and High exposure tie; it has the lowest average risk ({_fmt_avg(b.avg_risk)} vs "
        f"{_fmt_avg(r.avg_risk)} on {runner.label}).",
        4: _tie_sentence(b),
    }[decisive]
    if decisive == 4:
        return best, reason
    return best, f"{reason} {time_note}"


def _fmt_duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 60:
        return f"{minutes} min"
    hours, mins = divmod(minutes, 60)
    return f"{hours} h {mins} min" if mins else f"{hours} h"


def _fmt_avg(value: float | None) -> str:
    return "unknown" if value is None else f"{value:.2f}"


def _tie_sentence(s: Summary) -> str:
    worst = Level(s.max_level).label.lower() if s.max_level is not None else "unknown"
    if s.severe_plus_mi == 0 and s.high_mi == 0:
        return (
            f"No route meets High or Severe weather (worst is {worst}) and average risk is within 0.1, "
            "so the shortest travel time wins."
        )
    return "Weather exposure is the same on every route to within half a mile, so the shortest travel time wins."
