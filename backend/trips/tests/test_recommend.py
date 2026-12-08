from trips.services.recommend import Candidate, recommend, summarize
from trips.services.risk import Level

L, M, H, S, NT = Level.LOW, Level.MODERATE, Level.HIGH, Level.SEVERE, Level.NO_TRAVEL


def test_segment_takes_worse_end():
    s = summarize([0, 10, 20], [L, S, L])
    assert s.miles_by_level[S] == 20
    assert s.severe_plus_mi == 20
    assert s.avg_risk == 3.0
    assert s.max_level == S


def test_unknown_segments_excluded_from_average():
    s = summarize([0, 10, 20], [M, M, None])
    assert s.unknown_mi == 10
    assert s.avg_risk == 1.0


def _cand(cid, levels, miles, hours):
    return Candidate(cid, cid, summarize(miles, levels), hours * 3600)


def test_fewest_severe_beats_faster():
    fast_stormy = _cand("A", [L, S, L], [0, 10, 20], 5)
    slow_clear = _cand("B", [L, H, L], [0, 10, 20], 6)
    best, why = recommend([fast_stormy, slow_clear])
    assert best.id == "B"
    assert "Severe" in why and "1 h longer" in why


def test_no_travel_is_worse_than_more_severe_miles():
    some_no_travel = _cand("A", [L, NT, L], [0, 5, 10], 5)
    lots_of_severe = _cand("B", [S, S, S, S], [0, 10, 20, 30], 6)
    best, _ = recommend([some_no_travel, lots_of_severe])
    assert best.id == "B"


def test_high_miles_break_severe_tie():
    a = _cand("A", [L, H, L], [0, 10, 20], 5)
    b = _cand("B", [L, M, L], [0, 10, 20], 6)
    best, why = recommend([a, b])
    assert best.id == "B" and "High" in why


def test_average_risk_breaks_high_tie():
    a = _cand("A", [M, M, M], [0, 10, 20], 5)
    b = _cand("B", [L, L, M], [0, 10, 20], 6)
    best, why = recommend([a, b])
    assert best.id == "B" and "average risk" in why


def test_time_decides_when_risk_equal():
    a = _cand("A", [L, L], [0, 10], 6)
    b = _cand("B", [L, L], [0, 10], 5)
    best, why = recommend([a, b])
    assert best.id == "B" and "fastest route wins" in why


def test_tiny_average_difference_does_not_override_time():
    # 0.02 avg-risk difference is noise; the 2 h faster route should win.
    a = _cand("A", [L] * 50 + [M], list(range(0, 510, 10)), 5)
    b = _cand("B", [L] * 51, list(range(0, 510, 10)), 7)
    best, _ = recommend([a, b])
    assert best.id == "A"


def test_avg_tolerance_is_relative_to_best_not_bucketed():
    # Regression: 0.12 vs 0.04 used to land in different 0.1 buckets and drop the fastest route,
    # while the sentence claimed time had decided. 0.08 apart is within tolerance: fastest wins.
    fast = _cand("A", [L] * 22 + [M] * 3, list(range(0, 250, 10)), 26)
    slow = _cand("B", [L] * 24 + [M], list(range(0, 250, 10)), 30)
    assert fast.summary.avg_risk - slow.summary.avg_risk < 0.1
    best, why = recommend([fast, slow])
    assert best.id == "A" and "fastest route wins" in why


def test_rationale_explains_why_fastest_lost():
    fast = _cand("A", [L, H, L], [0, 10, 20], 5)
    mid = _cand("B", [L, M, L], [0, 10, 20], 6)
    slow = _cand("C", [L, M, L], [0, 10, 20], 7)
    best, why = recommend([fast, mid, slow])
    assert best.id == "B"
    assert "fewer High-risk miles" in why
    assert "1 h longer than A" in why
