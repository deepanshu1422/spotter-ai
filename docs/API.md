# Stormline API

Base URL: `https://api-production-3b3df9b9.up.railway.app/api` (local: `http://localhost:8000/api`)

The API is stateless JSON over HTTPS: no auth, no database, no sessions. Each response is computed from live providers (OpenRouteService or OSRM for routes, Open-Meteo for forecasts) and cached in memory for 30 minutes.

| Method | Path | Purpose |
|---|---|---|
| GET | [`/health`](#get-health) | Liveness check |
| GET | [`/geocode?q=`](#get-geocode) | Place search for the From / To boxes |
| POST | [`/trips/plan`](#post-tripsplan) | Three routes, checkpoint weather, risk, recommendation |
| POST | [`/trips/heatmap`](#post-tripsheatmap) | Hourly weather field along the corridor, 0–48 h |

Conventions:

- **Coordinates.** Objects use `{lat, lon}`. Arrays are always `[lon, lat]`, GeoJSON order.
- **Times.** ISO 8601 with offset. Responses are in UTC (`+00:00`).
- **Units.** Miles, mph, inches per hour, pounds, seconds.
- **Risk levels.** Integers `0`–`4`: Low, Moderate, High, Severe, No travel. `null` means no forecast covers that time (past the ~7-day horizon). Unknown is never treated as calm.

---

## GET /health

```bash
curl https://api-production-3b3df9b9.up.railway.app/api/health
```

```json
{ "ok": true }
```

---

## GET /geocode

Autocomplete for a place name. Uses the ORS geocoder limited to US, CA and MX when a key is set; otherwise falls back to Photon. Results are cached for each query.

| Param | Type | Notes |
|---|---|---|
| `q` | string | Under 2 characters returns `{"results": []}` without calling the provider |

```bash
curl "https://api-production-3b3df9b9.up.railway.app/api/geocode?q=Denver"
```

```json
{
  "results": [
    { "label": "Denver, CO, USA", "lon": -104.985798, "lat": 39.740959 },
    { "label": "Denver County, CO, USA", "lon": -104.87635, "lat": 39.76204 }
  ]
}
```

Errors: `502` when the geocoder is unreachable.

---

## POST /trips/plan

Plans up to three distinct heavy-goods routes. Checks the forecast at every checkpoint for the hour the truck is expected there (HOS rest included). Then scores each route and picks one, with a one-sentence reason.

### Request

| Field | Type | Rules |
|---|---|---|
| `origin` | `{lat, lon, label?}` | lat −90..90, lon −180..180; `label` is optional and only echoed |
| `destination` | `{lat, lon, label?}` | same |
| `departure` | ISO datetime | No more than 1 h in the past and no more than 5 days ahead (forecasts beyond that are unreliable) |
| `load_lb` | number | 0–200,000. Passed to the HGV router as weight, and used by the wind rules below |
| `interval_mi` | `10` \| `25` \| `50` | Checkpoint spacing |
| `hours_of_service` | boolean | Default `true`. Adds the 30-min break after 8 h of driving and the 10-h reset after 11 h |

```bash
curl -X POST https://api-production-3b3df9b9.up.railway.app/api/trips/plan \
  -H 'content-type: application/json' \
  -d '{
    "origin":      {"label": "Denver, CO",  "lat": 39.7392, "lon": -104.9903},
    "destination": {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
    "departure": "2026-12-08T11:47:15Z",
    "load_lb": 38000,
    "interval_mi": 50,
    "hours_of_service": true
  }'
```

### Response `200`

Trimmed from a real response (arrays shortened):

```json
{
  "departure": "2026-12-08T11:47:15+00:00",
  "load_lb": 38000.0,
  "interval_mi": 50,
  "hours_of_service": true,
  "provider": "openrouteservice-hgv",
  "recommended_id": "r0",
  "rationale": "No route meets High or Severe weather (worst here is low) and average risk is within 0.1 of the best, so the fastest route wins.",
  "delay_suggestion": null,
  "routes": [
    {
      "id": "r0",
      "label": "Route A",
      "provider": "openrouteservice-hgv",
      "distance_mi": 1003.2,
      "drive_s": 69119,
      "total_s": 108719,
      "arrival": "2026-12-09T17:59:14.300000+00:00",
      "geometry": [[-104.99029, 39.73847], "…"],
      "times": [0, 62, 131, "…"],
      "stops": [
        { "kind": "break", "mile": 415.8, "lon": -97.99508, "lat": 40.82194,
          "start": "2026-12-08T19:47:15+00:00", "duration_s": 1800.0 },
        { "kind": "rest",  "mile": 574.3, "lon": -95.42107, "lat": 41.49791,
          "start": "2026-12-08T23:17:15+00:00", "duration_s": 36000.0 }
      ],
      "checkpoints": [
        { "index": 0, "mile": 0, "lon": -104.99029, "lat": 39.73847,
          "eta": "2026-12-08T11:47:15+00:00", "drive_hours": 0.0,
          "wind_mph": 3.2, "gust_mph": 4.1, "rain_in_hr": 0.0, "snow_in_hr": 0.0,
          "level": 0, "reasons": [] }
      ],
      "summary": {
        "miles_by_level": { "0": 1003.2, "1": 0.0, "2": 0.0, "3": 0.0, "4": 0.0 },
        "severe_plus_mi": 0.0,
        "high_mi": 0.0,
        "no_travel_mi": 0.0,
        "unknown_mi": 0.0,
        "avg_risk": 0.0,
        "max_level": 0
      }
    }
  ],
  "corridor": [[-104.1527, 39.8351], [-104.9903, 39.7385], "…"]
}
```

### Fields

**Top level**

| Field | Meaning |
|---|---|
| `provider` | Router behind Route A. `openrouteservice-hgv` respects truck weight. `osrm-car` is the public fallback (no weight restriction) |
| `recommended_id` | `id` of the chosen route |
| `rationale` | One sentence naming the rule that decided it (see [Recommendation](#recommendation)) |
| `delay_suggestion` | `null` unless even the best route has Severe or No-travel miles (see below) |
| `corridor` | `[lon, lat]` points to send to `/trips/heatmap` (≤ 220) |

**Route**

| Field | Meaning |
|---|---|
| `provider` | `openrouteservice-hgv` or `osrm-car` (that request fell back to OSRM, e.g. after an ORS rate limit). A `+via` suffix marks a detour alternative forced through a nearby town |
| `drive_s` / `total_s` | Driving time vs. wall-clock time including HOS stops |
| `geometry` + `times` | Same length. `times[i]` is wall-clock seconds after departure at `geometry[i]`. Each HOS stop appears as two vertices at the same spot, so interpolating keeps the truck parked. Thinned to ~3k vertices per 1,000 mi |
| `stops[].kind` | `break` (30 min) or `rest` (10 h) |
| `checkpoints[]` | One every `interval_mi`, plus the destination. Weather is interpolated between forecast hours at `eta` |
| `checkpoints[].reasons` | Why the level was set, e.g. `"Wind 28 mph → Moderate"`, `"Wind 47 mph with load > 30,000 lb → No Travel"`. `["No forecast available for this time"]` when `level` is `null` |
| `summary.miles_by_level` | Miles at each level. Each checkpoint covers the stretch up to the next one |
| `summary.avg_risk` | Mile-weighted mean level over known miles; `null` if none are known (ranked as No travel, the worst case) |

**`delay_suggestion`** (only when the best route has Severe or No-travel miles). The API retries departures 1–24 h later against forecasts it already holds, so this costs no extra provider calls:

```json
{ "delay_hours": 6, "route_id": "r1", "route_label": "Route B", "high_mi": 25.0,
  "message": "Leaving 6 h later clears all Severe and No-Travel miles on Route B." }
```

If no delay helps: `{ "delay_hours": null, "message": "No departure in the next 24 h avoids Severe conditions on any route." }`

### Risk rules

Each checkpoint gets the worst of wind, rain and snow. Lower bounds are inclusive.

| Condition | Moderate | High | Severe | No travel |
|---|---|---|---|---|
| Wind (mph) | ≥ 25 | ≥ 35 | ≥ 45 | ≥ 55 |
| Rain (in/hr) | ≥ 0.10 | ≥ 0.25 | ≥ 0.50 | > 1.00 |
| Snow (in/hr) | ≥ 0.5 | ≥ 1.0 | ≥ 2.0 | > 3.0 |

Load rules only ever raise a level:

- Wind ≥ 45 mph and load > 30,000 lb → No travel
- Wind ≥ 35 mph and load > 40,000 lb → Severe

### Recommendation

The routes go through elimination rounds. Each round keeps only the routes within a tolerance of the best value in that round. The last round picks the fastest survivor.

1. No-travel miles (within 0.5 mi of the best)
2. Severe-or-worse miles (within 0.5 mi)
3. High miles (within 0.5 mi)
4. Average risk (within 0.1)
5. Total time: the fastest survivor wins

`rationale` names the round that knocked out the fastest route, or explains why the fastest route survived every round.

---

## POST /trips/heatmap

Hourly weather for a set of points, 0–48 h after departure. The client sends `corridor` from the plan response. The map then switches hours by changing a paint expression, without refetching.

### Request

| Field | Type | Rules |
|---|---|---|
| `points` | `[[lon, lat], …]` | 1–500 points |
| `departure` | ISO datetime | Hour 0 |
| `load_lb` | number | 0–200,000 (load rules apply to `risk`) |

### Response `200`

```json
{
  "hours":  ["2026-12-08T10:00:00+00:00", "… 49 entries"],
  "points": [[-104.99, 39.74], [-87.63, 41.88]],
  "risk":   [[0, 0, 0.4, "…"], ["…"]],
  "wind":   [[5.2, 4.7, 3.4, "…"], ["…"]],
  "rain":   [[0.0, 0.0, "…"], ["…"]],
  "snow":   [[0.0, 0.0, "…"], ["…"]]
}
```

Each metric is indexed `[point][hour]` and parallel to `points` and `hours` (49 hours, 0–48 inclusive). `risk` is a smooth `0`–`4.99` score where `floor(risk)` always equals the discrete level from the table above. It rises gradually inside each band so the heatmap fades instead of stepping. Values are `null` past the forecast horizon. Forecasts are snapped to a 0.25° grid, so nearby points share one lookup.

---

## Errors

| Status | When | Body |
|---|---|---|
| `400` | Validation failed | DRF field errors, e.g. `{"departure": ["Departure is in the past."], "interval_mi": ["\"30\" is not a valid choice."]}` |
| `422` | No drivable route between the points (`/trips/plan`) | `{"error": "…"}` |
| `502` | Router, geocoder or weather provider failed | `{"error": "…"}` |
| `503` | Open-Meteo rate limit hit | `{"error": "…", "retry_after": 30}` plus a `Retry-After: 30` header |

The web client treats `503` as "provider busy". It waits `Retry-After`, retries up to 4 times and shows that state, instead of failing. ORS rate limits (40 requests/min on the free key) never reach the client: that one route quietly falls back to OSRM, and its `provider` field says so.

## CORS

Browser access is limited to the origins in `CORS_ALLOWED_ORIGINS` / `CORS_ALLOWED_ORIGIN_REGEXES` (the Vercel app in production). `curl` and server-to-server calls are not restricted.
