import type { LonLat, RouteOption } from "../api/types";

export interface TruckState {
  position: LonLat;
  mile: number;
  status: "not-departed" | "driving" | "break" | "rest" | "arrived";
}

/** Where the truck is `offsetS` seconds after departure (binary search over the route timeline). */
export function truckAt(route: RouteOption, offsetS: number, cumMiles: number[]): TruckState {
  const { geometry: g, times: t } = route;
  if (offsetS <= 0) return { position: g[0], mile: 0, status: "not-departed" };
  if (offsetS >= t[t.length - 1]) return { position: g[g.length - 1], mile: cumMiles[cumMiles.length - 1], status: "arrived" };

  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= offsetS) lo = mid;
    else hi = mid;
  }
  const a = g[lo];
  const b = g[hi];
  const parked = a[0] === b[0] && a[1] === b[1] && t[hi] - t[lo] >= 25 * 60;
  if (parked) {
    const stop = route.stops.find((s) => Math.abs(s.lon - a[0]) < 1e-4 && Math.abs(s.lat - a[1]) < 1e-4);
    return { position: a, mile: cumMiles[lo], status: stop?.kind ?? "rest" };
  }
  const f = t[hi] === t[lo] ? 0 : (offsetS - t[lo]) / (t[hi] - t[lo]);
  return {
    position: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
    mile: cumMiles[lo] + (cumMiles[hi] - cumMiles[lo]) * f,
    status: "driving",
  };
}

export function cumulativeMiles(coords: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + haversineMi(coords[i - 1], coords[i]));
  return out;
}

function haversineMi(a: LonLat, b: LonLat): number {
  const R = 3958.7613;
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
