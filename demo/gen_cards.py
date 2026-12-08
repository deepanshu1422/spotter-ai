"""Build cards/data.js: every code excerpt is cut from the repo (or git history) by name, never retyped.

Run from anywhere: python demo/gen_cards.py
"""
import json
import os
import re
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WORK = os.path.join(HERE, "work")


def read(path: str, rev: str | None = None) -> list[str]:
    if rev:
        text = subprocess.run(["git", "-C", ROOT, "show", f"{rev}:{path}"], capture_output=True, text=True, check=True).stdout
    else:
        text = open(os.path.join(ROOT, path)).read()
    return text.splitlines()


def block(path: str, start: str, end: str | None = None, n: int | None = None, rev: str | None = None, skip_blank_end=True):
    """Lines from the first line matching `start` up to (not incl.) the line matching `end`, or `n` lines."""
    lines = read(path, rev)
    i = next(k for k, l in enumerate(lines) if re.search(start, l))
    if n is not None:
        j = i + n
    else:
        j = next(k for k in range(i + 1, len(lines)) if re.search(end, lines[k]))
    chunk = lines[i:j]
    while skip_blank_end and chunk and not chunk[-1].strip():
        chunk.pop()
    return {"file": path, "first": i + 1, "lines": chunk, "rev": rev}


def hl(pane: dict, pattern: str, count: int = 1, cue: str = "") -> dict:
    """Highlight `count` lines starting at the first line matching `pattern` (indices within the pane)."""
    k = next(i for i, l in enumerate(pane["lines"]) if re.search(pattern, l))
    return {"from": k, "to": k + count - 1, "cue": cue}


S = "backend/trips/services/"


def cards() -> dict:
    out = {}

    out["title"] = {"kind": "title"}
    out["end"] = {"kind": "end"}
    out["phone"] = {"kind": "phone", "eyebrow": "09 · Mobile", "title": "Same app, reordered for a phone", "cues": [
        {"text": "Map first", "cue": "map first"}, {"text": "Timeline under the map, not over it", "cue": "timeline"},
        {"text": "Results below", "cue": "results"}, {"text": "Form folds to one line", "cue": "folds"},
        {"text": "Recommendation one scroll away", "cue": "single scroll"},
    ]}
    # Cue words from the s02 narration, in order: each lights the matching part of the diagram.
    out["arch"] = {"kind": "arch", "cues": [
        {"id": "web", "cue": "front"}, {"id": "api", "cue": "back"}, {"id": "nodb", "cue": "database"},
        {"id": "ors", "cue": "OpenRouteService"}, {"id": "osrm", "cue": "OSRM"}, {"id": "meteo", "cue": "Open-Meteo"},
        {"id": "p0", "cue": "POST"}, {"id": "p1", "cue": "route,"}, {"id": "p2", "cue": "checkpoints,"},
        {"id": "p3", "cue": "arrival"}, {"id": "p4", "cue": "batch,"}, {"id": "p5", "cue": "score"},
        {"id": "p6", "cue": "rank,"}, {"id": "heat", "cue": "heatmap"},
    ]}

    # --- arrival times
    edge = block(S + "sampling.py", r"^def drive_time_at_mile", r"^def sample_checkpoints")
    hos = block(S + "sampling.py", r"^def hos_stops", r"^@dataclass")
    out["code_sampling"] = {
        "kind": "code", "eyebrow": "03 · Arrival times", "title": "ETA = router's per-edge time + mandatory rest",
        "panes": [
            {**edge, "lang": "python", "hl": [hl(edge, r"bisect_right", 1, "comes from"), hl(edge, r"lerp\(route.vertex_time_s", 1, "per-edge")]},
            {**hos, "lang": "python", "hl": [hl(hos, r"brk = ", 2, "Then hours"), hl(hos, r"if rest < total", 4, "ten-hour reset"), hl(hos, r"^def wall_offset_s", 3, "Every checkpoint")]},
        ],
    }

    # --- weather + risk
    fc = block(S + "weather.py", r"def covers", r"^def snap")
    out["code_weather"] = {
        "kind": "code", "eyebrow": "04 · Weather and risk", "title": "Interpolate between hours. Unknown is not calm.",
        "panes": [{**fc, "lang": "python", "hl": [hl(fc, r"pos = ", 3, "interpolated"), hl(fc, r"if not self.covers", 2, "Past the"), hl(fc, r"if a is None", 2, "gaps")]}],
    }
    consts = block(S + "risk.py", r"^WIND_BOUNDS", r"^def _band")
    band = block(S + "risk.py", r"^def _band", r"^def wind_level")
    load = block(S + "risk.py", r"^def _load_rule", r"^def _continuous")
    out["code_risk"] = {
        "kind": "code", "eyebrow": "04 · Weather and risk", "title": "Table edges explicit; load rules only raise",
        "panes": [
            {**consts, "lang": "python", "hl": [hl(consts, r"WIND_NO_TRAVEL", 1, "edges"), hl(consts, r"RAIN_NO_TRAVEL", 1, "inclusive"), hl(consts, r"HEAVY_LOAD_SEVERE", 1, "Load rules")]},
            {**load, "lang": "python", "hl": [hl(load, r"wind_mph >= 35", 2, "thirty-five")]},
        ],
    }

    # --- recommendation: before / after
    before = block(S + "recommend.py", r"^def rank_key", r"^@dataclass", rev="368cd7b")
    rounds = block(S + "recommend.py", r"^ROUNDS = ", r"^def recommend")
    out["diff_rec"] = {
        "kind": "code", "eyebrow": "05 · The recommendation", "title": "Bug found live: fixed buckets → tolerance from the best",
        "panes": [
            {**before, "lang": "python", "label": "before · rounded 0.1 buckets", "tone": "bad",
             "hl": [hl(before, r"round\(avg / AVG_RISK_STEP\)", 1, "fixed buckets")]},
            {**rounds, "lang": "python", "label": "after · elimination rounds", "tone": "good",
             "hl": [hl(rounds, r'\("avg"', 1, "elimination"), hl(rounds, r"survivors = ", 1, "Measuring")]},
        ],
    }
    test = block("backend/trips/tests/test_recommend.py", r"^def test_avg_tolerance_is_relative", r"^def test_rationale")
    out["test_rec"] = {
        "kind": "code", "eyebrow": "05 · The recommendation", "title": "Pinned with a regression test",
        "panes": [{**test, "lang": "python", "hl": [hl(test, r"best, why = recommend", 2, "pins")]}],
        "terminal": {"cmd": "pytest trips/tests/test_recommend.py -v", "lines": open(os.path.join(WORK, "pytest_rec.txt")).read().splitlines()},
    }

    # --- routing alternatives
    det = block(S + "routing.py", r"^\s+perp = \(", r"^\s+for attempt in range")
    dist = block(S + "routing.py", r"^\s+for route in ordered", r"^\s+return \[r for r, _ in kept\]")
    out["code_routing"] = {
        "kind": "code", "eyebrow": "06 · Alternative routes", "title": "Detours that stay on real highways",
        "panes": [
            {**det, "lang": "python", "hl": [hl(det, r"perp = ", 2, "sideways"), hl(det, r"via = _nearest_town", 1, "nearest town")]},
            {**dist, "lang": "python", "hl": [hl(dist, r"_backtrack_share\(route\)", 2, "revisits"), hl(dist, r"DUPLICATE_OVERLAP", 2, "overlap"), hl(dist, r"MAX_DETOUR_FACTOR", 2, "sixty")]},
        ],
    }

    # --- heatmap
    heat = block("frontend/src/components/MapView.tsx", r"const last = heatmap.hours.length", r"const hasData")
    out["code_heat"] = {
        "kind": "code", "eyebrow": "07 · Heatmap performance", "title": "Scrubbing swaps one paint expression",
        "panes": [{**heat, "lang": "typescript", "hl": [hl(heat, r"const value", 5, "")]}],
    }

    # --- resilience
    view = block("backend/trips/views.py", r"^def _rate_limited", r"^def _upstream_error")
    client = block("frontend/src/App.tsx", r"The weather provider has a per-minute quota", n=3)
    fetch = block(S + "routing.py", r"^def _fetch", r"^# ------")
    out["code_resilience"] = {
        "kind": "code", "eyebrow": "08 · Free-tier resilience", "title": "Rate limits degrade, they don't fail",
        "panes": [
            {**view, "lang": "python", "hl": [hl(view, r"HTTP_503", 2, "503")]},
            {**client, "lang": "typescript", "hl": [hl(client, r"retry:", 2, "client waits")]},
            {**fetch, "lang": "python", "hl": [hl(fetch, r"except RoutingRateLimited", 4, "falls back")]},
        ],
    }

    # --- tests + layout
    mods = []
    roles = {
        "routing.py": "ORS HGV, OSRM fallback, detours", "sampling.py": "checkpoints, ETAs, HOS",
        "weather.py": "Open-Meteo batch, cache, interp.", "risk.py": "risk table + load rules",
        "recommend.py": "summaries, elimination rounds", "heatmap.py": "corridor grid, 48 h",
        "planner.py": "POST /plan pipeline", "geocode.py": "place search", "geo.py": "distance helpers",
    }
    for f, role in roles.items():
        n = len(read(S + f))
        mods.append({"name": f, "lines": n, "role": role})
    out["tests"] = {
        "kind": "tests", "eyebrow": "10 · Code and tests", "title": "Small modules, offline tests",
        "modules": mods,
        "terminal": {"cmd": "pytest -v", "lines": open(os.path.join(WORK, "pytest_all.txt")).read().splitlines()},
    }
    return out


if __name__ == "__main__":
    data = cards()
    os.makedirs(os.path.join(HERE, "cards"), exist_ok=True)
    with open(os.path.join(HERE, "cards", "data.js"), "w") as fh:
        fh.write("window.CARDS = " + json.dumps(data, indent=1) + ";\n")
    print("cards:", ", ".join(data))
