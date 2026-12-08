import type { ExpressionSpecification, LngLatBoundsLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import MapGL, { Layer, type MapLayerMouseEvent, type MapRef, Marker, NavigationControl, Popup, Source } from "react-map-gl/maplibre";
import type { Checkpoint, Heatmap, LonLat, RouteOption, Stop, TripPlan } from "../api/types";
import { fmtDuration, fmtTime } from "../lib/format";
import { riskColor, riskLabel, RISK_COLORS, UNKNOWN_COLOR } from "../lib/risk";
import { cumulativeMiles, truckAt } from "../lib/timeline";
import { DESKTOP_QUERY, useMediaQuery } from "../hooks/useMediaQuery";
import { EndpointIcon } from "./PlaceInput";

// OpenFreeMap Liberty, vendored in /public with its slow Natural Earth raster layer removed and
// green land fills muted so they don't read as "Low" risk. Shows roads, cities and state lines.
// If its vector tiles can't be reached, fall back to CARTO Voyager.
const MAP_STYLES = ["/map-style.json", "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json"];
const US_VIEW = { longitude: -96, latitude: 39, zoom: 3.6 };

export type HeatMetric = "risk" | "wind" | "rain" | "snow";

/**
 * Maps each metric onto the 0-4 risk scale using the assessment's band edges, so one colour ramp
 * (and the legend) reads the same for every layer: 25 mph wind sits exactly where Moderate starts.
 */
const SCORE_STOPS: Record<HeatMetric, number[] | null> = {
  risk: null, // already 0-4 (includes the load rules)
  wind: [0, 0, 25, 1, 35, 2, 45, 3, 55, 4],
  rain: [0, 0, 0.1, 1, 0.25, 2, 0.5, 3, 1, 4],
  snow: [0, 0, 0.5, 1, 1, 2, 2, 3, 3, 4],
};
const METRIC_KEY: Record<HeatMetric, string> = { risk: "r", wind: "w", rain: "p", snow: "s" };

type PopupState =
  | { kind: "checkpoint"; cp: Checkpoint }
  | { kind: "stop"; stop: Stop }
  | { kind: "cell"; lon: number; lat: number; values: Record<HeatMetric, number | null> };

interface Props {
  plan: TripPlan | null;
  heatmap: Heatmap | null;
  selectedId: string | null;
  hoveredId: string | null;
  hour: number;
  metric: HeatMetric;
  showHeatmap: boolean;
  focusCheckpoint: Checkpoint | null;
  onSelectRoute: (id: string) => void;
  onHoverRoute: (id: string | null) => void;
}

export function MapView(props: Props) {
  const { plan, heatmap, selectedId, hoveredId, hour, metric, showHeatmap, focusCheckpoint } = props;
  const mapRef = useRef<MapRef>(null);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [cursor, setCursor] = useState("");
  const [styleIndex, setStyleIndex] = useState(0);
  const [mapReady, setMapReady] = useState(false);

  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null;
  const cumMiles = useMemo(() => (selected ? cumulativeMiles(selected.geometry) : []), [selected]);

  // Fit the map to all routes whenever a new plan arrives.
  useEffect(() => {
    if (!plan || !mapRef.current) return;
    // Leave room at the bottom for the timeline panel that floats over the map.
    mapRef.current.fitBounds(boundsOf(plan.routes.flatMap((r) => r.geometry)), {
      // Desktop: leave room for the timeline panel floating over the map. Phones: it sits below.
      padding: isDesktop
        ? { top: 50, left: 40, right: 50, bottom: 170 }
        : { top: 36, left: 24, right: 48, bottom: 28 },
      duration: 900,
    });
    setPopup(null);
  }, [plan]);

  // Fly to a checkpoint picked from the table.
  useEffect(() => {
    if (!focusCheckpoint || !mapRef.current) return;
    mapRef.current.flyTo({ center: [focusCheckpoint.lon, focusCheckpoint.lat], zoom: Math.max(mapRef.current.getZoom(), 7), duration: 700 });
    setPopup({ kind: "checkpoint", cp: focusCheckpoint });
  }, [focusCheckpoint]);

  const truck = selected ? truckAt(selected, hour * 3600, cumMiles) : null;

  const onClick = (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    if (f?.layer.id === "checkpoints") {
      const cp = selected?.checkpoints[f.properties.index as number];
      if (cp) setPopup({ kind: "checkpoint", cp });
      return;
    }
    if (f?.layer.id === "stops") {
      const stop = selected?.stops[f.properties.i as number];
      if (stop) setPopup({ kind: "stop", stop });
      return;
    }
    if (f?.layer.id === "route-hit") {
      props.onSelectRoute(f.properties.id as string);
      return;
    }
    if (showHeatmap && heatmap && mapRef.current) {
      const cell = nearestCell(mapRef.current, heatmap, e.point.x, e.point.y, hour);
      setPopup(cell);
    }
  };

  return (
    <MapGL
      ref={mapRef}
      initialViewState={US_VIEW}
      mapStyle={MAP_STYLES[styleIndex]}
      onLoad={() => setMapReady(true)}
      onError={(e) => {
        // Style or tile host failed before the map came up: try the next basemap.
        if (!mapReady && styleIndex < MAP_STYLES.length - 1) setStyleIndex((i) => i + 1);
        else console.warn("map error", e.error);
      }}
      style={{ width: "100%", height: "100%" }}
      interactiveLayerIds={plan ? ["checkpoints", "stops", "route-hit"] : []}
      cursor={cursor}
      onMouseMove={(e) => {
        const f = e.features?.[0];
        setCursor(f ? "pointer" : "");
        const id = f?.layer.id === "route-hit" ? (f.properties.id as string) : null;
        if (id !== hoveredId) props.onHoverRoute(id);
      }}
      onMouseLeave={() => props.onHoverRoute(null)}
      onClick={onClick}
      dragRotate={false}
      // Phones get a one-line credit (below) instead of MapLibre's box, which opens over the routes.
      attributionControl={isDesktop ? { compact: true } : false}
    >
      {!isDesktop && (
        <div className="pointer-events-auto absolute right-1 bottom-1 rounded-sm bg-white/80 px-1 text-[9.5px] leading-[14px] text-muted">
          <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ©{" "}
          <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
        </div>
      )}
      <NavigationControl position="top-right" showCompass={false} />

      {heatmap && (
        <HeatmapLayer heatmap={heatmap} hour={hour} metric={metric} visible={showHeatmap} beforeId={plan ? "route-alt" : undefined} />
      )}

      {plan && (
        <>
          <RouteLines plan={plan} selectedId={selectedId} hoveredId={hoveredId} />
          {selected && <SelectedRoute route={selected} cumMiles={cumMiles} />}
          <Endpoints plan={plan} />
          <RouteTags plan={plan} selectedId={selectedId} onSelect={props.onSelectRoute} />
        </>
      )}

      {truck && truck.status !== "not-departed" && truck.status !== "arrived" && (
        <Marker longitude={truck.position[0]} latitude={truck.position[1]} anchor="center">
          <div
            className="grid size-7 place-items-center rounded-md border-2 border-white bg-ink text-white shadow-lg"
            title={`Truck: mile ${Math.round(truck.mile)} (${truck.status})`}
          >
            <TruckIcon />
          </div>
        </Marker>
      )}

      {popup && <MapPopup popup={popup} onClose={() => setPopup(null)} hourLabel={heatmap?.hours[Math.round(hour)]} />}
    </MapGL>
  );
}

// ------------------------------------------------------------------ layers

const RouteLines = memo(function RouteLines({
  plan,
  selectedId,
  hoveredId,
}: {
  plan: TripPlan;
  selectedId: string | null;
  hoveredId: string | null;
}) {
  const data = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: plan.routes.map((r) => ({
        type: "Feature" as const,
        properties: { id: r.id },
        geometry: { type: "LineString" as const, coordinates: r.geometry },
      })),
    }),
    [plan],
  );
  const notSelected: ExpressionSpecification = ["!=", ["get", "id"], selectedId ?? ""];
  return (
    <Source id="routes" type="geojson" data={data}>
      <Layer
        id="route-alt"
        type="line"
        filter={notSelected}
        layout={{ "line-join": "round", "line-cap": "round" }}
        paint={{
          "line-color": ["case", ["==", ["get", "id"], hoveredId ?? ""], "#1c1f23", "#4b5563"],
          "line-width": ["case", ["==", ["get", "id"], hoveredId ?? ""], 5, 3.5],
          "line-opacity": 0.7,
          "line-dasharray": [2, 1.5],
        }}
      />
      {/* Wide invisible line so routes are easy to hover/click. */}
      <Layer id="route-hit" type="line" paint={{ "line-color": "#000", "line-width": 16, "line-opacity": 0 }} />
    </Source>
  );
});

const SelectedRoute = memo(function SelectedRoute({ route, cumMiles }: { route: RouteOption; cumMiles: number[] }) {
  const segments = useMemo(() => riskSegments(route, cumMiles), [route, cumMiles]);
  const checkpoints = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: route.checkpoints.map((cp) => ({
        type: "Feature" as const,
        properties: { index: cp.index, color: riskColor(cp.level) },
        geometry: { type: "Point" as const, coordinates: [cp.lon, cp.lat] },
      })),
    }),
    [route],
  );
  const stops = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: route.stops.map((s, i) => ({
        type: "Feature" as const,
        properties: { i, rest: s.kind === "rest" },
        geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] },
      })),
    }),
    [route],
  );
  return (
    <>
      <Source id="selected-route" type="geojson" data={segments}>
        <Layer
          id="selected-casing"
          type="line"
          layout={{ "line-join": "round", "line-cap": "round" }}
          paint={{ "line-color": "#ffffff", "line-width": 9 }}
        />
        <Layer
          id="selected-line"
          type="line"
          layout={{ "line-join": "round", "line-cap": "round" }}
          paint={{ "line-color": ["get", "color"], "line-width": 5.5 }}
        />
      </Source>
      <Source id="checkpoints" type="geojson" data={checkpoints}>
        <Layer
          id="checkpoints"
          type="circle"
          paint={{
            "circle-color": ["get", "color"],
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 3.5, 8, 6.5],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.75,
          }}
        />
      </Source>
      <Source id="stops" type="geojson" data={stops}>
        {/* HOS stops: 10-h rest = large navy dot, 30-min break = small slate dot. */}
        <Layer
          id="stops"
          type="circle"
          paint={{
            "circle-color": ["case", ["get", "rest"], "#0f172a", "#475569"],
            "circle-radius": ["case", ["get", "rest"], 7.5, 5.5],
            "circle-stroke-color": "#fff",
            "circle-stroke-width": 2,
          }}
        />
      </Source>
    </>
  );
});

const HeatmapLayer = memo(function HeatmapLayer({
  heatmap,
  hour,
  metric,
  visible,
  beforeId,
}: {
  heatmap: Heatmap;
  hour: number;
  metric: HeatMetric;
  visible: boolean;
  beforeId?: string;
}) {
  // All 49 hours x 4 metrics live in feature properties, so scrubbing only swaps a paint expression:
  // no data is re-uploaded and the GPU re-blends the kernel. That is what keeps the slider at 60 fps.
  const data = useMemo(() => {
    const grids: Record<HeatMetric, Heatmap["risk"]> = { risk: heatmap.risk, wind: heatmap.wind, rain: heatmap.rain, snow: heatmap.snow };
    return {
      type: "FeatureCollection" as const,
      features: heatmap.points.map((pt, i) => {
        const properties: Record<string, number> = {};
        for (const m of Object.keys(grids) as HeatMetric[]) {
          grids[m][i].forEach((v, h) => {
            if (v != null) properties[`${METRIC_KEY[m]}${h}`] = v;
          });
        }
        return { type: "Feature" as const, properties, geometry: { type: "Point" as const, coordinates: pt } };
      }),
    };
  }, [heatmap]);

  const radiusMi = useMemo(() => estimateSpacingMi(heatmap.points), [heatmap]);

  const last = heatmap.hours.length - 1;
  const i = Math.min(Math.floor(hour), last);
  const j = Math.min(i + 1, last);
  const f = hour - i;
  const key = METRIC_KEY[metric];
  // Blend the two bracketing forecast hours so the field morphs continuously while scrubbing.
  const value: ExpressionSpecification = [
    "+",
    ["*", 1 - f, ["coalesce", ["get", `${key}${i}`], 0]],
    ["*", f, ["coalesce", ["get", `${key}${j}`], 0]],
  ];
  const stops = SCORE_STOPS[metric];
  const score = (stops ? ["interpolate", ["linear"], value, ...stops] : value) as ExpressionSpecification;
  const hasData: ExpressionSpecification = ["has", `${key}${i}`];

  // Each corridor point is drawn as a soft disc coloured by its own value (not a density sum), sized
  // to overlap its neighbours: the result is a continuous field whose colour is the real risk there.
  // Metres per pixel at zoom z is ~ 156543 * cos(lat) / 2^z, so a radius in miles scales with 2^z.
  const lat = heatmap.points[0]?.[1] ?? 40;
  const pxPerMiAtZ0 = 1609.344 / (156543 * Math.cos((lat * Math.PI) / 180));
  const r0 = radiusMi * pxPerMiAtZ0;

  return (
    <Source id="heat" type="geojson" data={data}>
      <Layer
        id="heat"
        type="circle"
        beforeId={beforeId}
        filter={hasData}
        layout={{ visibility: visible ? "visible" : "none" }}
        paint={{
          "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 0, r0, 12, r0 * 4096],
          "circle-blur": 1,
          "circle-color": [
            "interpolate",
            ["linear"],
            score,
            0,
            "#cfe6d3",
            0.9,
            RISK_COLORS[0],
            1,
            RISK_COLORS[1],
            2,
            RISK_COLORS[2],
            3,
            RISK_COLORS[3],
            4,
            RISK_COLORS[4],
          ],
          "circle-opacity": ["interpolate", ["linear"], score, 0, 0.28, 1, 0.45, 3, 0.6, 4, 0.65],
          "circle-pitch-alignment": "map",
        }}
      />
    </Source>
  );
});

/** Disc radius in miles: generous multiple of the typical neighbour spacing so discs merge into a field. */
function estimateSpacingMi(points: LonLat[]): number {
  const sample = points.slice(0, 60);
  const d = sample
    .map((a, i) => {
      let best = Infinity;
      points.forEach((b, k) => {
        if (k === i) return;
        const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180) * 69.17;
        const dy = (b[1] - a[1]) * 69.17;
        best = Math.min(best, Math.hypot(dx, dy));
      })
      return best;
    })
    .filter(Number.isFinite)
    .sort((x, y) => x - y);
  const p75 = d.length ? d[Math.floor(d.length * 0.75)] : 25;
  return Math.max(20, p75 * 1.6);
}

const Endpoints = memo(function Endpoints({ plan }: { plan: TripPlan }) {
  const g = plan.routes[0].geometry;
  return (
    <>
      <Marker longitude={g[0][0]} latitude={g[0][1]} anchor="center">
        <Pin kind="start" />
      </Marker>
      <Marker longitude={g[g.length - 1][0]} latitude={g[g.length - 1][1]} anchor="center">
        <Pin kind="end" />
      </Marker>
    </>
  );
});

/** Letter tag on each route, placed where the routes are furthest apart so they never stack. */
const RouteTags = memo(function RouteTags({
  plan,
  selectedId,
  onSelect,
}: {
  plan: TripPlan;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const spots = useMemo(() => tagPositions(plan.routes), [plan]);
  return (
    <>
      {plan.routes.map((r, i) => (
        <Marker key={r.id} longitude={spots[i][0]} latitude={spots[i][1]} anchor="center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(r.id);
            }}
            className={`rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] font-medium shadow-sm ring-1 ${
              r.id === selectedId ? "bg-accent text-white ring-white" : "bg-white text-ink ring-line hover:ring-ink"
            }`}
          >
            {r.label.slice(-1)}
            {r.id === plan.recommended_id ? " ✓" : ""}
          </button>
        </Marker>
      ))}
    </>
  );
});

function tagPositions(routes: RouteOption[]): LonLat[] {
  // For each route, pick the vertex (between 25% and 75% of the way) farthest from the other routes.
  return routes.map((route, i) => {
    const others = routes.filter((_, k) => k !== i).flatMap((r) => r.geometry.filter((_, v) => v % 8 === 0));
    const g = route.geometry;
    let best = g[Math.floor(g.length / 2)];
    let bestD = -1;
    for (let v = Math.floor(g.length * 0.25); v < g.length * 0.75; v += 6) {
      let d = Infinity;
      for (const o of others) d = Math.min(d, (o[0] - g[v][0]) ** 2 + (o[1] - g[v][1]) ** 2);
      if (d > bestD) {
        bestD = d;
        best = g[v];
      }
    }
    return best;
  });
}

// ------------------------------------------------------------------ popup

function MapPopup({ popup, onClose, hourLabel }: { popup: PopupState; onClose: () => void; hourLabel?: string }) {
  const [lon, lat] =
    popup.kind === "checkpoint" ? [popup.cp.lon, popup.cp.lat] : popup.kind === "stop" ? [popup.stop.lon, popup.stop.lat] : [popup.lon, popup.lat];
  return (
    <Popup longitude={lon} latitude={lat} onClose={onClose} closeOnClick={false} maxWidth="260px" offset={10} focusAfterOpen={false}>
      {popup.kind === "checkpoint" && <CheckpointDetails cp={popup.cp} />}
      {popup.kind === "stop" && (
        <div className="text-xs">
          <div className="font-semibold">{popup.stop.kind === "rest" ? "10-hour rest (HOS)" : "30-minute break (HOS)"}</div>
          <div className="text-muted">
            {fmtTime(popup.stop.start)} · {fmtDuration(popup.stop.duration_s)}
          </div>
        </div>
      )}
      {popup.kind === "cell" && (
        <div className="space-y-0.5 text-xs">
          <div className="font-semibold">Forecast {hourLabel ? fmtTime(hourLabel) : ""}</div>
          <Row label="Risk" value={popup.values.risk == null ? "–" : riskLabel(Math.floor(popup.values.risk) as 0)} />
          <Row label="Wind" value={fmt(popup.values.wind, 0, "mph")} />
          <Row label="Rain" value={fmt(popup.values.rain, 2, "in/hr")} />
          <Row label="Snow" value={fmt(popup.values.snow, 2, "in/hr")} />
        </div>
      )}
    </Popup>
  );
}

function CheckpointDetails({ cp }: { cp: Checkpoint }) {
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="font-semibold">Mile {Math.round(cp.mile)}</span>
        <span className="rounded-[3px] px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ background: riskColor(cp.level) }}>
          {riskLabel(cp.level)}
        </span>
      </div>
      <Row label="ETA" value={fmtTime(cp.eta)} />
      <Row label="Wind" value={`${fmt(cp.wind_mph, 0, "mph")} (gust ${fmt(cp.gust_mph, 0)})`} />
      <Row label="Rain" value={fmt(cp.rain_in_hr, 2, "in/hr")} />
      <Row label="Snow" value={fmt(cp.snow_in_hr, 2, "in/hr")} />
      {cp.reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-muted">
          {cp.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted">{label}</span>
      <span className="font-mono text-[11.5px] tabular-nums">{value}</span>
    </div>
  );
}

const fmt = (v: number | null, digits: number, unit = "") => (v == null ? "–" : `${v.toFixed(digits)}${unit ? " " + unit : ""}`);

// ------------------------------------------------------------------ helpers

function boundsOf(coords: LonLat[]): LngLatBoundsLike {
  let [minX, minY, maxX, maxY] = [180, 90, -180, -90];
  for (const [x, y] of coords) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

/** Split the route between consecutive checkpoints; each piece takes the worse of its two ends (same rule as the backend). */
function riskSegments(route: RouteOption, cumMiles: number[]) {
  const cps = route.checkpoints;
  const scale = cumMiles[cumMiles.length - 1] / (cps[cps.length - 1].mile || 1);
  const features = [];
  let v = 0;
  for (let k = 0; k < cps.length - 1; k++) {
    const startMi = cps[k].mile * scale;
    const endMi = cps[k + 1].mile * scale;
    const coords: LonLat[] = [[cps[k].lon, cps[k].lat]];
    while (v < cumMiles.length && cumMiles[v] <= startMi) v++;
    while (v < cumMiles.length && cumMiles[v] < endMi) coords.push(route.geometry[v++]);
    coords.push([cps[k + 1].lon, cps[k + 1].lat]);
    const a = cps[k].level;
    const b = cps[k + 1].level;
    const level = a == null || b == null ? null : (Math.max(a, b) as 0);
    features.push({
      type: "Feature" as const,
      properties: { color: level == null ? UNKNOWN_COLOR : RISK_COLORS[level] },
      geometry: { type: "LineString" as const, coordinates: coords },
    });
  }
  return { type: "FeatureCollection" as const, features };
}

function nearestCell(map: MapRef, heatmap: Heatmap, x: number, y: number, hour: number): PopupState | null {
  let best = -1;
  let bestD = 40 * 40; // within 40 px
  heatmap.points.forEach(([lon, lat], i) => {
    const p = map.project([lon, lat]);
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (best < 0) return null;
  const h = Math.min(Math.round(hour), heatmap.hours.length - 1);
  const [lon, lat] = heatmap.points[best];
  return {
    kind: "cell",
    lon,
    lat,
    values: { risk: heatmap.risk[best][h], wind: heatmap.wind[best][h], rain: heatmap.rain[best][h], snow: heatmap.snow[best][h] },
  };
}

function Pin({ kind }: { kind: "start" | "end" }) {
  return (
    <div className="rounded-[4px] bg-white p-[3px] shadow-md">
      <EndpointIcon kind={kind} size={14} />
    </div>
  );
}

function TruckIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M2 6h11v9H2zM13 9h4l3 3v3h-7z" />
      <circle cx="6" cy="17" r="2" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  );
}
