window.CARDS = {
 "title": {
  "kind": "title"
 },
 "end": {
  "kind": "end"
 },
 "phone": {
  "kind": "phone",
  "eyebrow": "09 \u00b7 Mobile",
  "title": "Same app, reordered for a phone",
  "cues": [
   {
    "text": "Map first",
    "cue": "map first"
   },
   {
    "text": "Timeline under the map, not over it",
    "cue": "timeline"
   },
   {
    "text": "Results below",
    "cue": "results"
   },
   {
    "text": "Form folds to one line",
    "cue": "folds"
   },
   {
    "text": "Recommendation one scroll away",
    "cue": "single scroll"
   }
  ]
 },
 "arch": {
  "kind": "arch",
  "cues": [
   {
    "id": "web",
    "cue": "front"
   },
   {
    "id": "api",
    "cue": "back"
   },
   {
    "id": "nodb",
    "cue": "database"
   },
   {
    "id": "ors",
    "cue": "OpenRouteService"
   },
   {
    "id": "osrm",
    "cue": "OSRM"
   },
   {
    "id": "meteo",
    "cue": "Open-Meteo"
   },
   {
    "id": "p0",
    "cue": "POST"
   },
   {
    "id": "p1",
    "cue": "route,"
   },
   {
    "id": "p2",
    "cue": "checkpoints,"
   },
   {
    "id": "p3",
    "cue": "arrival"
   },
   {
    "id": "p4",
    "cue": "batch,"
   },
   {
    "id": "p5",
    "cue": "score"
   },
   {
    "id": "p6",
    "cue": "rank,"
   },
   {
    "id": "heat",
    "cue": "heatmap"
   }
  ]
 },
 "code_sampling": {
  "kind": "code",
  "eyebrow": "03 \u00b7 Arrival times",
  "title": "ETA = router's per-edge time + mandatory rest",
  "panes": [
   {
    "file": "backend/trips/services/sampling.py",
    "first": 70,
    "lines": [
     "def drive_time_at_mile(route: Route, mile: float) -> tuple[LonLat, float]:",
     "    \"\"\"Interpolated position and cumulative driving seconds at a distance along the route.\"\"\"",
     "    miles = route.vertex_mi",
     "    if mile <= 0:",
     "        return route.coords[0], 0.0",
     "    if mile >= miles[-1]:",
     "        return route.coords[-1], route.vertex_time_s[-1]",
     "    i = bisect.bisect_right(miles, mile)  # miles[i-1] <= mile < miles[i]",
     "    span = miles[i] - miles[i - 1]",
     "    t = (mile - miles[i - 1]) / span if span > 0 else 0.0",
     "    return (",
     "        lerp_point(route.coords[i - 1], route.coords[i], t),",
     "        lerp(route.vertex_time_s[i - 1], route.vertex_time_s[i], t),",
     "    )"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 7,
      "to": 7,
      "cue": "comes from"
     },
     {
      "from": 12,
      "to": 12,
      "cue": "per-edge"
     }
    ]
   },
   {
    "file": "backend/trips/services/sampling.py",
    "first": 37,
    "lines": [
     "def hos_stops(total_drive_s: float) -> list[Stop]:",
     "    \"\"\"Mandatory stops strictly before arrival, in order.\"\"\"",
     "    stops: list[Stop] = []",
     "    added = 0.0",
     "    shift_start = 0.0",
     "    while True:",
     "        brk = shift_start + HOS_BREAK_AFTER_S",
     "        rest = shift_start + HOS_SHIFT_DRIVE_S",
     "        if brk < total_drive_s:",
     "            stops.append(Stop(\"break\", brk, brk + added, HOS_BREAK_S))",
     "            added += HOS_BREAK_S",
     "        if rest < total_drive_s:",
     "            stops.append(Stop(\"rest\", rest, rest + added, HOS_RESET_S))",
     "            added += HOS_RESET_S",
     "            shift_start = rest",
     "        else:",
     "            return stops",
     "",
     "",
     "def wall_offset_s(drive_s: float, stops: list[Stop]) -> float:",
     "    \"\"\"Elapsed wall-clock time when the truck has driven `drive_s` seconds.\"\"\"",
     "    return drive_s + sum(s.duration_s for s in stops if s.drive_s < drive_s)"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 6,
      "to": 7,
      "cue": "Then hours"
     },
     {
      "from": 11,
      "to": 14,
      "cue": "ten-hour reset"
     },
     {
      "from": 19,
      "to": 21,
      "cue": "Every checkpoint"
     }
    ]
   }
  ]
 },
 "code_weather": {
  "kind": "code",
  "eyebrow": "04 \u00b7 Weather and risk",
  "title": "Interpolate between hours. Unknown is not calm.",
  "panes": [
   {
    "file": "backend/trips/services/weather.py",
    "first": 66,
    "lines": [
     "    def covers(self, when: datetime) -> bool:",
     "        return self.start_ts <= when.timestamp() <= self.end_ts",
     "",
     "    def at(self, when: datetime) -> Sample | None:",
     "        \"\"\"Interpolated conditions at `when`; None outside the horizon or where data is missing.\"\"\"",
     "        if not self.covers(when):",
     "            return None",
     "        pos = (when.timestamp() - self.start_ts) / 3600",
     "        i = min(int(pos), len(self.wind) - 2)",
     "        t = pos - i",
     "        values = []",
     "        for series in (self.wind, self.gust, self.rain, self.snow):",
     "            a, b = series[i], series[i + 1]",
     "            if a is None or b is None:",
     "                return None",
     "            values.append(a + (b - a) * t)",
     "        return Sample(*values)"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 7,
      "to": 9,
      "cue": "interpolated"
     },
     {
      "from": 5,
      "to": 6,
      "cue": "Past the"
     },
     {
      "from": 13,
      "to": 14,
      "cue": "gaps"
     }
    ]
   }
  ]
 },
 "code_risk": {
  "kind": "code",
  "eyebrow": "04 \u00b7 Weather and risk",
  "title": "Table edges explicit; load rules only raise",
  "panes": [
   {
    "file": "backend/trips/services/risk.py",
    "first": 39,
    "lines": [
     "WIND_BOUNDS = (25.0, 35.0, 45.0)",
     "WIND_NO_TRAVEL = 55.0  # inclusive",
     "RAIN_BOUNDS = (0.10, 0.25, 0.50)",
     "RAIN_NO_TRAVEL = 1.00  # exclusive",
     "SNOW_BOUNDS = (0.5, 1.0, 2.0)",
     "SNOW_NO_TRAVEL = 3.0  # exclusive",
     "",
     "HEAVY_LOAD_NO_TRAVEL_LB = 30_000",
     "HEAVY_LOAD_SEVERE_LB = 40_000"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 1,
      "to": 1,
      "cue": "edges"
     },
     {
      "from": 3,
      "to": 3,
      "cue": "inclusive"
     },
     {
      "from": 8,
      "to": 8,
      "cue": "Load rules"
     }
    ]
   },
   {
    "file": "backend/trips/services/risk.py",
    "first": 100,
    "lines": [
     "def _load_rule(wind_mph: float, load_lb: float) -> tuple[Level | None, str]:",
     "    if wind_mph >= WIND_NO_TRAVEL:",
     "        return Level.NO_TRAVEL, f\"Wind {wind_mph:.0f} mph \u2265 55 \u2192 No Travel for any load\"",
     "    if wind_mph >= 45 and load_lb > HEAVY_LOAD_NO_TRAVEL_LB:",
     "        return Level.NO_TRAVEL, f\"Wind {wind_mph:.0f} mph with load > 30,000 lb \u2192 No Travel\"",
     "    if wind_mph >= 35 and load_lb > HEAVY_LOAD_SEVERE_LB:",
     "        return Level.SEVERE, f\"Wind {wind_mph:.0f} mph with load > 40,000 lb \u2192 Severe\"",
     "    return None, \"\""
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 5,
      "to": 6,
      "cue": "thirty-five"
     }
    ]
   }
  ]
 },
 "diff_rec": {
  "kind": "code",
  "eyebrow": "05 \u00b7 The recommendation",
  "title": "Bug found live: fixed buckets \u2192 tolerance from the best",
  "panes": [
   {
    "file": "backend/trips/services/recommend.py",
    "first": 68,
    "lines": [
     "def rank_key(summary: Summary, duration_s: float) -> tuple:",
     "    def miles(v: float) -> float:",
     "        return round(v / MILES_STEP)",
     "",
     "    avg = summary.avg_risk if summary.avg_risk is not None else float(Level.NO_TRAVEL)",
     "    return (",
     "        miles(summary.no_travel_mi),",
     "        miles(summary.severe_plus_mi),",
     "        miles(summary.high_mi),",
     "        round(avg / AVG_RISK_STEP),",
     "        duration_s,",
     "    )"
    ],
    "rev": "368cd7b",
    "lang": "python",
    "label": "before \u00b7 rounded 0.1 buckets",
    "tone": "bad",
    "hl": [
     {
      "from": 9,
      "to": 9,
      "cue": "fixed buckets"
     }
    ]
   },
   {
    "file": "backend/trips/services/recommend.py",
    "first": 86,
    "lines": [
     "ROUNDS = (",
     "    (\"no_travel\", lambda s: s.no_travel_mi, MILES_STEP),",
     "    (\"severe\", lambda s: s.severe_plus_mi, MILES_STEP),",
     "    (\"high\", lambda s: s.high_mi, MILES_STEP),",
     "    (\"avg\", _avg, AVG_RISK_STEP),",
     ")",
     "",
     "",
     "def eliminate(candidates: list[Candidate]) -> tuple[Candidate, dict[str, str]]:",
     "    \"\"\"Run the elimination rounds. Returns the winner and, per eliminated route id, the round it lost.\"\"\"",
     "    pool = list(candidates)",
     "    lost_in: dict[str, str] = {}",
     "    for name, metric, tol in ROUNDS:",
     "        best = min(metric(c.summary) for c in pool)",
     "        survivors = [c for c in pool if metric(c.summary) <= best + tol + 1e-9]",
     "        for c in pool:",
     "            if c not in survivors:",
     "                lost_in[c.id] = name",
     "        pool = survivors",
     "    return min(pool, key=lambda c: c.duration_s), lost_in"
    ],
    "rev": null,
    "lang": "python",
    "label": "after \u00b7 elimination rounds",
    "tone": "good",
    "hl": [
     {
      "from": 4,
      "to": 4,
      "cue": "elimination"
     },
     {
      "from": 14,
      "to": 14,
      "cue": "Measuring"
     }
    ]
   }
  ]
 },
 "test_rec": {
  "kind": "code",
  "eyebrow": "05 \u00b7 The recommendation",
  "title": "Pinned with a regression test",
  "panes": [
   {
    "file": "backend/trips/tests/test_recommend.py",
    "first": 69,
    "lines": [
     "def test_avg_tolerance_is_relative_to_best_not_bucketed():",
     "    # Regression: 0.12 vs 0.04 used to land in different 0.1 buckets and drop the fastest route,",
     "    # while the sentence claimed time had decided. 0.08 apart is within tolerance: fastest wins.",
     "    fast = _cand(\"A\", [L] * 22 + [M] * 3, list(range(0, 250, 10)), 26)",
     "    slow = _cand(\"B\", [L] * 24 + [M], list(range(0, 250, 10)), 30)",
     "    assert fast.summary.avg_risk - slow.summary.avg_risk < 0.1",
     "    best, why = recommend([fast, slow])",
     "    assert best.id == \"A\" and \"fastest route wins\" in why"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 6,
      "to": 7,
      "cue": "pins"
     }
    ]
   }
  ],
  "terminal": {
   "cmd": "pytest trips/tests/test_recommend.py -v",
   "lines": [
    "trips/tests/test_recommend.py::test_segment_takes_worse_end PASSED",
    "trips/tests/test_recommend.py::test_unknown_segments_excluded_from_average PASSED",
    "trips/tests/test_recommend.py::test_fewest_severe_beats_faster PASSED",
    "trips/tests/test_recommend.py::test_no_travel_is_worse_than_more_severe_miles PASSED",
    "trips/tests/test_recommend.py::test_high_miles_break_severe_tie PASSED",
    "trips/tests/test_recommend.py::test_average_risk_breaks_high_tie PASSED",
    "trips/tests/test_recommend.py::test_time_decides_when_risk_equal PASSED",
    "trips/tests/test_recommend.py::test_tiny_average_difference_does_not_override_time PASSED",
    "trips/tests/test_recommend.py::test_avg_tolerance_is_relative_to_best_not_bucketed PASSED",
    "trips/tests/test_recommend.py::test_rationale_explains_why_fastest_lost PASSED",
    "============================== 10 passed in 0.01s =============================="
   ]
  }
 },
 "code_routing": {
  "kind": "code",
  "eyebrow": "06 \u00b7 Alternative routes",
  "title": "Detours that stay on real highways",
  "panes": [
   {
    "file": "backend/trips/services/routing.py",
    "first": 220,
    "lines": [
     "    perp = (-north / length, east / length)  # unit vector, left of travel direction",
     "    mid = ((origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2)",
     "    raw = [offset_point(mid, perp[0] * f * length, perp[1] * f * length) for f in DETOUR_OFFSETS]",
     "",
     "    def one(point: LonLat) -> Route | None:",
     "        # A waypoint dropped in open country routes up a dead-end side road and back (a spur), or",
     "        # fails to snap at all. Steering through the nearest town keeps detours on real highways.",
     "        via = _nearest_town(point) or point"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 0,
      "to": 1,
      "cue": "sideways"
     },
     {
      "from": 7,
      "to": 7,
      "cue": "nearest town"
     }
    ]
   },
   {
    "file": "backend/trips/services/routing.py",
    "first": 276,
    "lines": [
     "    for route in ordered:",
     "        if route.duration_s > fastest * MAX_DETOUR_FACTOR:",
     "            continue",
     "        if route.provider.endswith(\"+via\") and _backtrack_share(route) > max_backtrack:",
     "            continue",
     "        cells = _cells(route)",
     "        if all(_overlap(cells, other) < DUPLICATE_OVERLAP for _, other in kept):",
     "            kept.append((route, cells))"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 3,
      "to": 4,
      "cue": "revisits"
     },
     {
      "from": 6,
      "to": 7,
      "cue": "overlap"
     },
     {
      "from": 1,
      "to": 2,
      "cue": "sixty"
     }
    ]
   }
  ]
 },
 "code_heat": {
  "kind": "code",
  "eyebrow": "07 \u00b7 Heatmap performance",
  "title": "Scrubbing swaps one paint expression",
  "panes": [
   {
    "file": "frontend/src/components/MapView.tsx",
    "first": 316,
    "lines": [
     "  const last = heatmap.hours.length - 1;",
     "  const i = Math.min(Math.floor(hour), last);",
     "  const j = Math.min(i + 1, last);",
     "  const f = hour - i;",
     "  const key = METRIC_KEY[metric];",
     "  // Blend the two bracketing forecast hours so the field morphs continuously while scrubbing.",
     "  const value: ExpressionSpecification = [",
     "    \"+\",",
     "    [\"*\", 1 - f, [\"coalesce\", [\"get\", `${key}${i}`], 0]],",
     "    [\"*\", f, [\"coalesce\", [\"get\", `${key}${j}`], 0]],",
     "  ];",
     "  const stops = SCORE_STOPS[metric];",
     "  const score = (stops ? [\"interpolate\", [\"linear\"], value, ...stops] : value) as ExpressionSpecification;"
    ],
    "rev": null,
    "lang": "typescript",
    "hl": [
     {
      "from": 6,
      "to": 10,
      "cue": ""
     }
    ]
   }
  ]
 },
 "code_resilience": {
  "kind": "code",
  "eyebrow": "08 \u00b7 Free-tier resilience",
  "title": "Rate limits degrade, they don't fail",
  "panes": [
   {
    "file": "backend/trips/views.py",
    "first": 19,
    "lines": [
     "def _rate_limited(exc: Exception) -> Response:",
     "    log.info(\"weather rate limited: %s\", exc)",
     "    resp = Response({\"error\": str(exc), \"retry_after\": 30}, status=status.HTTP_503_SERVICE_UNAVAILABLE)",
     "    resp[\"Retry-After\"] = \"30\"",
     "    return resp"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 2,
      "to": 3,
      "cue": "503"
     }
    ]
   },
   {
    "file": "frontend/src/App.tsx",
    "first": 44,
    "lines": [
     "    // The weather provider has a per-minute quota; when it says \"busy\", wait it out and retry.",
     "    retry: (count, err) => (err instanceof ApiError && err.retryable ? count < 4 : count < 1),",
     "    retryDelay: (_count, err) => (err instanceof ApiError && err.retryable ? 30_000 : 2_000),"
    ],
    "rev": null,
    "lang": "typescript",
    "hl": [
     {
      "from": 1,
      "to": 2,
      "cue": "client waits"
     }
    ]
   },
   {
    "file": "backend/trips/services/routing.py",
    "first": 162,
    "lines": [
     "def _fetch(waypoints: list[LonLat], load_lb: float, alternatives: bool) -> list[Route]:",
     "    if settings.ORS_API_KEY:",
     "        try:",
     "            return _ors_routes(waypoints, load_lb, alternatives)",
     "        except RoutingRateLimited:",
     "            # Free ORS key allows 40 requests/min. Rather than drop a route, use OSRM for this one;",
     "            # its provider tag says so and the UI labels it.",
     "            log.warning(\"ORS rate limited; falling back to OSRM for %d waypoints\", len(waypoints))",
     "    return _osrm_routes(waypoints, alternatives)"
    ],
    "rev": null,
    "lang": "python",
    "hl": [
     {
      "from": 4,
      "to": 7,
      "cue": "falls back"
     }
    ]
   }
  ]
 },
 "tests": {
  "kind": "tests",
  "eyebrow": "10 \u00b7 Code and tests",
  "title": "Small modules, offline tests",
  "modules": [
   {
    "name": "routing.py",
    "lines": 319,
    "role": "ORS HGV, OSRM fallback, detours"
   },
   {
    "name": "sampling.py",
    "lines": 162,
    "role": "checkpoints, ETAs, HOS"
   },
   {
    "name": "weather.py",
    "lines": 165,
    "role": "Open-Meteo batch, cache, interp."
   },
   {
    "name": "risk.py",
    "lines": 132,
    "role": "risk table + load rules"
   },
   {
    "name": "recommend.py",
    "lines": 150,
    "role": "summaries, elimination rounds"
   },
   {
    "name": "heatmap.py",
    "lines": 84,
    "role": "corridor grid, 48 h"
   },
   {
    "name": "planner.py",
    "lines": 183,
    "role": "POST /plan pipeline"
   },
   {
    "name": "geocode.py",
    "lines": 68,
    "role": "place search"
   },
   {
    "name": "geo.py",
    "lines": 46,
    "role": "distance helpers"
   }
  ],
  "terminal": {
   "cmd": "pytest -v",
   "lines": [
    "trips/tests/test_api.py::test_rejects_bad_interval PASSED",
    "trips/tests/test_api.py::test_rejects_far_future_departure PASSED",
    "trips/tests/test_api.py::test_plan_passes_parsed_input PASSED",
    "trips/tests/test_api.py::test_routing_error_is_422 PASSED",
    "trips/tests/test_api.py::test_health PASSED",
    "trips/tests/test_api.py::test_weather_rate_limit_is_503_with_retry_after PASSED",
    "trips/tests/test_recommend.py::test_segment_takes_worse_end PASSED",
    "trips/tests/test_recommend.py::test_unknown_segments_excluded_from_average PASSED",
    "trips/tests/test_recommend.py::test_fewest_severe_beats_faster PASSED",
    "trips/tests/test_recommend.py::test_no_travel_is_worse_than_more_severe_miles PASSED",
    "trips/tests/test_recommend.py::test_high_miles_break_severe_tie PASSED",
    "trips/tests/test_recommend.py::test_average_risk_breaks_high_tie PASSED",
    "trips/tests/test_recommend.py::test_time_decides_when_risk_equal PASSED",
    "trips/tests/test_recommend.py::test_tiny_average_difference_does_not_override_time PASSED",
    "trips/tests/test_recommend.py::test_avg_tolerance_is_relative_to_best_not_bucketed PASSED",
    "trips/tests/test_recommend.py::test_rationale_explains_why_fastest_lost PASSED",
    "trips/tests/test_risk.py::test_wind_bands[0-0] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[24.9-0] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[25-1] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[34.9-1] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[35-2] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[44.9-2] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[45-3] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[54.9-3] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[55-4] PASSED",
    "trips/tests/test_risk.py::test_wind_bands[80-4] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0-0] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.09-0] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.1-1] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.24-1] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.25-2] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.49-2] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[0.5-3] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[1.0-3] PASSED",
    "trips/tests/test_risk.py::test_rain_bands[1.01-4] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[0-0] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[0.49-0] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[0.5-1] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[0.99-1] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[1.0-2] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[1.99-2] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[2.0-3] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[3.0-3] PASSED",
    "trips/tests/test_risk.py::test_snow_bands[3.01-4] PASSED",
    "trips/tests/test_risk.py::test_worst_condition_wins PASSED",
    "trips/tests/test_risk.py::test_load_rules[55-0-4] PASSED",
    "trips/tests/test_risk.py::test_load_rules[45-30000-3] PASSED",
    "trips/tests/test_risk.py::test_load_rules[45-30001-4] PASSED",
    "trips/tests/test_risk.py::test_load_rules[54.9-45000-4] PASSED",
    "trips/tests/test_risk.py::test_load_rules[35-40000-2] PASSED",
    "trips/tests/test_risk.py::test_load_rules[35-40001-3] PASSED",
    "trips/tests/test_risk.py::test_load_rules[44.9-60000-3] PASSED",
    "trips/tests/test_risk.py::test_load_rules[34.9-60000-1] PASSED",
    "trips/tests/test_risk.py::test_load_rule_never_lowers_weather_level PASSED",
    "trips/tests/test_risk.py::test_load_rule_reason_is_reported PASSED",
    "trips/tests/test_risk.py::test_calm_has_no_reasons PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[0-0-0-0] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[20-0-0-0] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[30-0.05-0-0] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[40-0-0-45000] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[50-0-0-35000] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[10-1.0-0-0] PASSED",
    "trips/tests/test_risk.py::test_heat_score_stays_in_discrete_band[10-0-3.0-0] PASSED",
    "trips/tests/test_routing.py::test_distinct_drops_duplicates_and_slow_detours PASSED",
    "trips/tests/test_routing.py::test_plan_routes_tops_up_with_detours PASSED",
    "trips/tests/test_routing.py::test_same_origin_destination_rejected PASSED",
    "trips/tests/test_routing.py::test_ors_request_carries_truck_weight PASSED",
    "trips/tests/test_routing.py::test_backtracking_detour_is_dropped PASSED",
    "trips/tests/test_routing.py::test_ors_rate_limit_falls_back_to_osrm PASSED",
    "trips/tests/test_routing.py::test_plan_routes_is_cached PASSED",
    "trips/tests/test_routing.py::test_detour_waypoint_snaps_to_nearest_town PASSED",
    "trips/tests/test_sampling.py::test_checkpoint_count_includes_destination[10-11] PASSED",
    "trips/tests/test_sampling.py::test_checkpoint_count_includes_destination[25-5] PASSED",
    "trips/tests/test_sampling.py::test_checkpoint_count_includes_destination[50-3] PASSED",
    "trips/tests/test_sampling.py::test_eta_follows_speed PASSED",
    "trips/tests/test_sampling.py::test_hos_schedule_for_long_drive PASSED",
    "trips/tests/test_sampling.py::test_no_stops_for_short_drive PASSED",
    "trips/tests/test_sampling.py::test_wall_time_includes_stops PASSED",
    "trips/tests/test_sampling.py::test_checkpoint_after_rest_is_shifted PASSED",
    "trips/tests/test_sampling.py::test_timeline_is_monotonic_and_parks_at_stops PASSED",
    "trips/tests/test_weather.py::test_interpolates_between_hours PASSED",
    "trips/tests/test_weather.py::test_outside_horizon_is_unknown PASSED",
    "trips/tests/test_weather.py::test_missing_values_are_unknown_not_calm PASSED",
    "trips/tests/test_weather.py::test_nearby_points_share_one_fetch PASSED",
    "trips/tests/test_weather.py::test_rate_limit_raises_retryable_error PASSED",
    "============================== 85 passed in 0.14s =============================="
   ]
  }
 }
};
