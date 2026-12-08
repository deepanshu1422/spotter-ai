"""Route summaries and the recommendation.

Miles per level: the stretch between two consecutive checkpoints takes the *worse* of its two
end levels (a conservative reading: if either end is Severe, assume the stretch is). If either
end has no forecast (beyond the horizon), the stretch counts as unknown and is left out of the
averages.

Choosing follows the assessment's order of preference as a sequence of elimination rounds.
Each round keeps every route within a tolerance of the best value; the next round only
breaks ties among the survivors:

    1. No-Travel miles      (compared first: 10 No-Travel miles must never beat 50 Severe ones)
    2. Severe-or-worse miles
    3. High miles           (miles compared to within half a mile: provider rounding noise)
    4. average risk         (distance-weighted level; routes within 0.1 of the best survive, so a
                             small difference does not override a large time saving)
    5. shortest travel time

Tolerances are relative to the best route, not fixed buckets: with buckets, 0.04 and 0.06 would
"differ" while 0.06 and 0.14 would "tie".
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


@dataclass(frozen=True)
class Candidate:
    id: str
    label: str
    summary: Summary
    duration_s: float


def _avg(s: Summary) -> float:
    return s.avg_risk if s.avg_risk is not None else float(Level.NO_TRAVEL)  # unknown = assume worst


# (name, metric, tolerance) for each elimination round, in order of preference.
ROUNDS = (
    ("no_travel", lambda s: s.no_travel_mi, MILES_STEP),
    ("severe", lambda s: s.severe_plus_mi, MILES_STEP),
    ("high", lambda s: s.high_mi, MILES_STEP),
    ("avg", _avg, AVG_RISK_STEP),
)


def eliminate(candidates: list[Candidate]) -> tuple[Candidate, dict[str, str]]:
    """Run the elimination rounds. Returns the winner and, per eliminated route id, the round it lost."""
    pool = list(candidates)
    lost_in: dict[str, str] = {}
    for name, metric, tol in ROUNDS:
        best = min(metric(c.summary) for c in pool)
        survivors = [c for c in pool if metric(c.summary) <= best + tol + 1e-9]
        for c in pool:
            if c not in survivors:
                lost_in[c.id] = name
        pool = survivors
    return min(pool, key=lambda c: c.duration_s), lost_in


def recommend(candidates: list[Candidate]) -> tuple[Candidate, str]:
    """Pick the best route and explain, in a sentence or two, why it beats the fastest one."""
    best, lost_in = eliminate(candidates)
    fastest = min(candidates, key=lambda c: c.duration_s)
    if len(candidates) == 1:
        return best, "Only one route is available."
    if best is fastest:
        return best, _fastest_wins_sentence(best, candidates)

    b, f = best.summary, fastest.summary
    longer = f"It takes {_fmt_duration(best.duration_s - fastest.duration_s)} longer than {fastest.label}, the fastest."
    reason = {
        "no_travel": f"Least No-Travel exposure: {b.no_travel_mi:.0f} mi vs {f.no_travel_mi:.0f} mi on {fastest.label}.",
        "severe": f"Fewest Severe miles: {b.severe_plus_mi:.0f} mi vs {f.severe_plus_mi:.0f} mi on {fastest.label}.",
        "high": f"Severe exposure ties, and it has fewer High-risk miles: {b.high_mi:.0f} mi vs "
        f"{f.high_mi:.0f} mi on {fastest.label}.",
        "avg": f"Severe and High exposure tie, and its average risk is clearly lower: {_fmt_avg(b.avg_risk)} vs "
        f"{_fmt_avg(f.avg_risk)} on {fastest.label} (routes within 0.1 count as equal).",
    }[lost_in[fastest.id]]
    return best, f"{reason} {longer}"


def _fastest_wins_sentence(best: Candidate, candidates: list[Candidate]) -> str:
    s = best.summary
    worst = Level(s.max_level).label.lower() if s.max_level is not None else "unknown"
    if all(c.summary.severe_plus_mi == 0 and c.summary.high_mi == 0 for c in candidates):
        return (
            f"No route meets High or Severe weather (worst here is {worst}) and average risk is within 0.1 "
            "of the best, so the fastest route wins."
        )
    return "No slower route has less Severe, High or average weather exposure, so the fastest route wins."


def _fmt_duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 60:
        return f"{minutes} min"
    hours, mins = divmod(minutes, 60)
    return f"{hours} h {mins} min" if mins else f"{hours} h"


def _fmt_avg(value: float | None) -> str:
    return "unknown" if value is None else f"{value:.2f}"
