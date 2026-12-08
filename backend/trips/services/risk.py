"""Weather risk classification, exactly as specified in the assessment.

Levels:            0 Low | 1 Moderate | 2 High | 3 Severe | 4 No Travel

    Wind (mph)     <25   | 25-34     | 35-44  | 45-54    | >=55
    Rain (in/hr)   <0.10 | 0.10-0.25 | 0.25-0.50 | 0.50-1.00 | >1.00
    Snow (in/hr)   <0.5  | 0.5-1.0   | 1.0-2.0   | 2.0-3.0   | >3.0

Shared band edges (e.g. rain 0.25 appears in both Moderate and High) are resolved by
making every lower bound inclusive, so 0.25 in/hr is High. The top band is the
exception the table states explicitly: wind is ">= 55" but rain/snow are "> 1.00" / "> 3.0",
so exactly 1.00 in/hr rain is Severe and exactly 3.0 in/hr snow is Severe.

Wind speeds in the table are whole numbers (25-34, 35-44); we treat them as continuous
ranges [25, 35), [35, 45), [45, 55) so 34.6 mph is still Moderate.

Load rules (applied on top of the weather level, never lowering it):
    wind >= 55                         -> No Travel (any load)
    45 <= wind < 55 and load > 30,000 lb -> No Travel
    35 <= wind < 45 and load > 40,000 lb -> Severe
"""
from dataclasses import dataclass, field
from enum import IntEnum


class Level(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return {0: "Low", 1: "Moderate", 2: "High", 3: "Severe", 4: "No Travel"}[self.value]


# Lower bounds of Moderate, High, Severe for each condition.
WIND_BOUNDS = (25.0, 35.0, 45.0)
WIND_NO_TRAVEL = 55.0  # inclusive
RAIN_BOUNDS = (0.10, 0.25, 0.50)
RAIN_NO_TRAVEL = 1.00  # exclusive
SNOW_BOUNDS = (0.5, 1.0, 2.0)
SNOW_NO_TRAVEL = 3.0  # exclusive

HEAVY_LOAD_NO_TRAVEL_LB = 30_000
HEAVY_LOAD_SEVERE_LB = 40_000


def _band(value: float, bounds: tuple[float, float, float]) -> Level:
    level = Level.LOW
    for i, lower in enumerate(bounds, start=1):
        if value >= lower:
            level = Level(i)
    return level


def wind_level(mph: float) -> Level:
    return Level.NO_TRAVEL if mph >= WIND_NO_TRAVEL else _band(mph, WIND_BOUNDS)


def rain_level(in_hr: float) -> Level:
    return Level.NO_TRAVEL if in_hr > RAIN_NO_TRAVEL else _band(in_hr, RAIN_BOUNDS)


def snow_level(in_hr: float) -> Level:
    return Level.NO_TRAVEL if in_hr > SNOW_NO_TRAVEL else _band(in_hr, SNOW_BOUNDS)


@dataclass(frozen=True)
class Assessment:
    level: Level
    reasons: list[str] = field(default_factory=list)


def assess(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: float) -> Assessment:
    """Classify one checkpoint. Returns the worst level plus human-readable reasons."""
    per_condition = {
        "wind": (wind_level(wind_mph), f"Wind {wind_mph:.0f} mph"),
        "rain": (rain_level(rain_in_hr), f"Rain {rain_in_hr:.2f} in/hr"),
        "snow": (snow_level(snow_in_hr), f"Snow {snow_in_hr:.2f} in/hr"),
    }
    level = max(lvl for lvl, _ in per_condition.values())
    reasons = [
        f"{text} → {lvl.label}"
        for lvl, text in per_condition.values()
        if lvl > Level.LOW and lvl == level
    ]

    load_level, load_reason = _load_rule(wind_mph, load_lb)
    if load_level is not None and load_level > level:
        level = load_level
        reasons = [load_reason]
    elif load_level is not None and load_level == level and load_reason not in reasons:
        reasons.append(load_reason)

    return Assessment(level=level, reasons=reasons)


def _load_rule(wind_mph: float, load_lb: float) -> tuple[Level | None, str]:
    if wind_mph >= WIND_NO_TRAVEL:
        return Level.NO_TRAVEL, f"Wind {wind_mph:.0f} mph ≥ 55 → No Travel for any load"
    if wind_mph >= 45 and load_lb > HEAVY_LOAD_NO_TRAVEL_LB:
        return Level.NO_TRAVEL, f"Wind {wind_mph:.0f} mph with load > 30,000 lb → No Travel"
    if wind_mph >= 35 and load_lb > HEAVY_LOAD_SEVERE_LB:
        return Level.SEVERE, f"Wind {wind_mph:.0f} mph with load > 40,000 lb → Severe"
    return None, ""


def _continuous(value: float, anchors: list[tuple[float, float]]) -> float:
    """Piecewise-linear map value -> 0..4 through (value, score) anchors."""
    if value <= anchors[0][0]:
        return anchors[0][1]
    for (x0, y0), (x1, y1) in zip(anchors, anchors[1:]):
        if value <= x1:
            return y0 + (y1 - y0) * (value - x0) / (x1 - x0)
    return anchors[-1][1]


def heat_score(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: float) -> float:
    """Smooth 0..4 risk used only to colour the heatmap.

    The discrete `assess` level is the source of truth; this rises continuously inside each band
    so the heatmap fades instead of stepping, and floor(score) always equals the discrete level.
    """
    discrete = assess(wind_mph, rain_in_hr, snow_in_hr, load_lb).level
    wind = _continuous(wind_mph, [(15, 0), (25, 1), (35, 2), (45, 3), (55, 4)])
    rain = _continuous(rain_in_hr, [(0.02, 0), (0.10, 1), (0.25, 2), (0.50, 3), (1.00, 4)])
    snow = _continuous(snow_in_hr, [(0.1, 0), (0.5, 1), (1.0, 2), (2.0, 3), (3.0, 4)])
    smooth = max(wind, rain, snow)
    # Stay inside the discrete band: at least the band floor, below the next band.
    return round(min(max(smooth, float(discrete)), discrete + 0.99), 2)
