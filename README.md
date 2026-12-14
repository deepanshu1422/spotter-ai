# Stormline: weather-aware truck routing

React + Django app that helps a truck driver choose the safest route using weather, load weight and travel time.

Enter an origin, a destination, a departure time and a load weight. The app:

1. builds **3 truck route options** (OpenRouteService `driving-hgv`, with the load weight as a restriction),
2. places a **checkpoint every 10, 25 or 50 miles** and works out the truck's **ETA** at each one, using the router's own per-edge speeds plus FMCSA hours-of-service stops,
3. reads the **forecast at each checkpoint for that ETA** (Open-Meteo, interpolated between hours),
4. classifies each checkpoint with the **risk and load rules** from the brief,
5. **recommends a route**: fewest Severe miles, then fewest High miles, then lowest average risk, then shortest time, and says in one sentence why,
6. draws every route, checkpoint, rest stop, risk level and ETA on a map, with a **corridor weather heatmap and a 0–48 h forecast slider** (runs at 60+ fps; play button included).

![architecture](docs/architecture.svg)

## Live

- App: https://stormline-kappa.vercel.app
- API: https://stormline-api.vercel.app/api/health

## Run locally

Requirements: Python 3.12, Node 20+.

```bash
# API
cd backend
python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env            # add ORS_API_KEY (free: openrouteservice.org/dev/#/signup)
.venv/bin/python manage.py runserver 8000

# Web (new terminal)
cd frontend
npm install
npm run dev                     # http://localhost:5173, proxies /api to :8000
```

Without `ORS_API_KEY` the API still works: it falls back to the public OSRM server (car profile, no weight restriction) and says so in the UI.

Tests: `cd backend && .venv/bin/pytest` (85 tests: every band edge, the load rules, sampling, HOS timing, recommendation order, route de-duplication, weather caching, API validation).

## How it works

### Routes (`backend/trips/services/routing.py`)
- OpenRouteService `driving-hgv` with `vehicle_type: hgv` and the load as a weight restriction (lb → t).
- Neither ORS nor OSRM reliably returns 3 alternatives for long trips (ORS computes alternatives only under ~100 km). When fewer than 3 come back, the API adds **detour candidates** forced through waypoints set 18% and 32% of the trip length to either side of the midpoint. It then drops near-duplicates (more than 80% of grid cells shared) and detours over 1.6× the fastest time, and keeps the 3 fastest distinct corridors.

### Checkpoints and ETAs (`sampling.py`)
- A checkpoint every `interval` miles from the origin, plus the destination.
- Driving time at any mile comes from the router's **per-edge durations** (ORS step durations spread over their edges; OSRM annotations). Slow city miles and fast interstate miles are both respected; there is no average-speed guess.
- **Hours of service** (on by default, can be switched off): a 30-min break after 8 h of driving and a 10-h reset after 11 h. A 17-hour drive arrives ~10.5 h later than the raw router says, and every weather sample after the first rest moves with it. Stops are drawn on the map and the truck marker stays parked during them.

### Weather (`weather.py`)
- Open-Meteo hourly `wind_speed_10m`, `wind_gusts_10m`, `rain`, `snowfall`, in mph and in/hr. Many locations go in each request, two requests run at a time, and a request retries when rate-limited.
- Points snap to a 0.1° cell (about the models' resolution), so nearby checkpoints share one forecast. Forecasts are cached for 30 min, so changing the 10/25/50 interval re-plans almost instantly.
- Values are **linearly interpolated** between the two hours around the ETA. Past the forecast horizon, or where the model has no value, a checkpoint is **"No forecast"** (grey), never "calm".

### Risk rules (`risk.py`)

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | <25 | 25–34 | 35–44 | 45–54 | ≥55 |
| Rain (in/hr) | <0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00 |
| Snow (in/hr) | <0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | >3.0 |

Load rules: wind ≥55 → No Travel for any load; 45–54 mph with >30,000 lb → No Travel; 35–44 mph with >40,000 lb → Severe.

How the brief's edge cases are read:
- **Shared band edges** (rain 0.25 appears in Moderate and High): the lower bound is inclusive, so 0.25 is High. The top band follows the table literally: wind **≥** 55 is No Travel, but rain and snow need **>** 1.00 and **>** 3.0, so exactly 1.00 in/hr rain is Severe.
- Wind bands are continuous: 34.6 mph is Moderate.
- "> 30,000 lb" is strict: exactly 30,000 lb at 45 mph stays Severe.
- A checkpoint's level is the worst of wind, rain and snow. A load rule can raise it but never lower it. Every checkpoint lists the rule that set its level.
- Wind means **sustained** 10 m wind. Gusts are shown but do not set the level, because the brief's thresholds are for wind speed.

### Recommendation (`recommend.py`)
- The stretch between two checkpoints takes the **worse** of its two ends (conservative). If either end has no forecast, the stretch counts as unknown.
- Routes go through elimination rounds in the assessment's order. Each round keeps every route within a tolerance of the best value, and the next round only breaks ties among the survivors:
  1. **No Travel miles**, then **Severe-or-worse miles**. No Travel counts as Severe; otherwise 10 No-Travel miles would "beat" 50 Severe miles.
  2. **High miles** (miles compared to within 0.5 mi: rounding noise between providers)
  3. **Average risk** (distance-weighted level; routes within 0.1 of the best survive, so a 0.01 difference cannot override hours of driving)
  4. **Travel time** (including HOS stops)
- Tolerances are measured from the best route, not fixed buckets. With 0.1 buckets, 0.04 and 0.06 would "differ" while 0.06 and 0.14 would "tie". That edge case once dropped the fastest route while the rationale credited travel time; there is a regression test for it.
- The rationale explains why the fastest route lost ("Fewest Severe miles: 0 mi vs 42 mi on Route A. It takes 38 min longer than Route A, the fastest."), or why the fastest one won.
- If even the best route has Severe miles, the API retries departures 1–24 h later against the forecasts it already has (no extra API calls). It then suggests the earliest one that clears them, as a one-click "Re-plan departing X h later".

### Heatmap (`heatmap.py`, `MapView.tsx`)
- Corridor points are spaced along every route, plus a parallel line 45 miles to each side, de-duplicated on a grid and capped at 220 points (each point counts against Open-Meteo's free quota).
- One request returns all 49 hours × 4 layers (risk incl. load rules, wind, rain, snow). Everything is stored once in GeoJSON feature properties, so **moving the slider only swaps a paint expression**: no data is re-uploaded, and the GPU redraws. The expression blends the two neighbouring forecast hours, so the field changes smoothly between hours, and playback holds 120 fps (worst frame 9 ms in testing).
- Each point is a soft disc coloured by **its own value** (not a density sum like a classic heatmap), mapped onto the same 0–4 scale and band edges as the checkpoints. Colours mean the same thing on every layer. Click anywhere on the field to read the values there.

## API

Full reference with request rules, real responses, risk table and errors: [docs/API.md](docs/API.md).

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/geocode?q=` | text | `{results: [{label, lat, lon}]}` |
| POST | `/api/trips/plan` | `{origin:{lat,lon,label}, destination, departure (ISO), load_lb, interval_mi: 10\|25\|50, hours_of_service}` | routes (geometry, timeline, stops, checkpoints, summary), `recommended_id`, `rationale`, `delay_suggestion`, `corridor` |
| POST | `/api/trips/heatmap` | `{points, departure, load_lb}` | `{hours[49], points, risk, wind, rain, snow}` |

Errors: 400 for invalid input (field messages), 422 when no route exists, 502 when a provider fails.

## Project layout

```
backend/   Django 5 + DRF, stateless (no database)
  trips/services/  routing · sampling · weather · risk · recommend · heatmap · planner · geocode
  trips/tests/     pytest
frontend/  Vite + React 19 + TypeScript, MapLibre GL (react-map-gl), TanStack Query, Tailwind 4
```

## Deploy
- **API → Vercel** from `backend/` (Django, detected automatically). Env: `DJANGO_SECRET_KEY`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `ORS_API_KEY`. The forecast cache is in memory, so each serverless instance keeps its own. `backend/Dockerfile` still runs the API on any container host (gunicorn, 1 worker × 8 threads).
- **Web → Vercel** from `frontend/`. Env: `VITE_API_URL=https://<api host>`.

## Trade-offs and limits
- ORS moved from `api.openrouteservice.org` (retired 2026-11-24, HTTP 410) to `api.heigit.org/openrouteservice`; the API uses the new host and a 10 km waypoint snap radius so detour points off the road network still route.
- Free provider tiers: ORS 2,000 directions/day, Open-Meteo 10,000 location-calls/day. Caching keeps a typical plan + heatmap to ~10 routing calls and ~300–500 weather points.
- Forecasts run 7 days out; departures are limited to the next 5 days, and anything beyond the horizon shows as "No forecast".
- Detour alternatives are heuristic. On a road network with only one sensible corridor, the 2nd and 3rd options can be clearly slower; they are still shown so the driver sees the trade-off.
- The HOS model is the core 8/11-hour rule only (no 14-hour window, 70-hour cycle, or sleeper-berth split).

## Loom walkthrough outline (5–10 min)
1. **Problem and demo (2 min)**: Seattle → Billings at 45,000 lb. Three routes, the recommended badge and the "why" sentence; hover and click routes; open checkpoint popups (ETA, values, rule fired).
2. **Interval and HOS (1 min)**: switch 10 / 25 / 50 mi. Point out the rest stop and how ETAs jump 10 h after it.
3. **Heatmap (1.5 min)**: scrub 0–48 h and press play; switch Risk / Wind / Rain / Snow; click the field. Explain why scrubbing stays smooth (paint expression only, hour blending).
4. **Logic (2.5 min)**: `risk.py` band edges and load rules, `recommend.py` ordering and the No-Travel-before-Severe choice, `sampling.py` per-edge ETA + HOS, `routing.py` detour alternatives; run `pytest`.
5. **Trade-offs (1 min)**: provider limits, caching, what I would add next (live traffic, a 14 h duty window, gust-aware risk, saved trips).
