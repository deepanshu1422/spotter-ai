import pytest

from trips.services.risk import Level, assess, heat_score, rain_level, snow_level, wind_level

L, M, H, S, NT = Level.LOW, Level.MODERATE, Level.HIGH, Level.SEVERE, Level.NO_TRAVEL


@pytest.mark.parametrize(
    "mph,expected",
    [(0, L), (24.9, L), (25, M), (34.9, M), (35, H), (44.9, H), (45, S), (54.9, S), (55, NT), (80, NT)],
)
def test_wind_bands(mph, expected):
    assert wind_level(mph) == expected


@pytest.mark.parametrize(
    "rate,expected",
    [(0, L), (0.09, L), (0.10, M), (0.24, M), (0.25, H), (0.49, H), (0.50, S), (1.00, S), (1.01, NT)],
)
def test_rain_bands(rate, expected):
    assert rain_level(rate) == expected


@pytest.mark.parametrize(
    "rate,expected",
    [(0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H), (2.0, S), (3.0, S), (3.01, NT)],
)
def test_snow_bands(rate, expected):
    assert snow_level(rate) == expected


def test_worst_condition_wins():
    result = assess(wind_mph=10, rain_in_hr=0.3, snow_in_hr=2.5, load_lb=10_000)
    assert result.level == S
    assert any("Snow" in r for r in result.reasons)


@pytest.mark.parametrize(
    "mph,load,expected",
    [
        (55, 0, NT),  # >= 55 is No Travel for any load
        (45, 30_000, S),  # exactly 30,000 is not "> 30,000"
        (45, 30_001, NT),
        (54.9, 45_000, NT),
        (35, 40_000, H),  # exactly 40,000 is not "> 40,000"
        (35, 40_001, S),
        (44.9, 60_000, S),
        (34.9, 60_000, M),  # below the 35 mph load threshold
    ],
)
def test_load_rules(mph, load, expected):
    assert assess(mph, 0, 0, load).level == expected


def test_load_rule_never_lowers_weather_level():
    # Snow already makes it No Travel; the Severe load rule must not downgrade it.
    assert assess(40, 0, 3.5, 50_000).level == NT


def test_load_rule_reason_is_reported():
    result = assess(40, 0, 0, 45_000)
    assert result.level == S
    assert result.reasons == ["Wind 40 mph with load > 40,000 lb → Severe"]


def test_calm_has_no_reasons():
    assert assess(5, 0, 0, 20_000).reasons == []


@pytest.mark.parametrize(
    "wind,rain,snow,load",
    [(0, 0, 0, 0), (20, 0, 0, 0), (30, 0.05, 0, 0), (40, 0, 0, 45_000), (50, 0, 0, 35_000), (10, 1.0, 0, 0), (10, 0, 3.0, 0)],
)
def test_heat_score_stays_in_discrete_band(wind, rain, snow, load):
    score = heat_score(wind, rain, snow, load)
    assert int(score) == assess(wind, rain, snow, load).level
