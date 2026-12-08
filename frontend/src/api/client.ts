import type { Heatmap, LonLat, Place, PlanRequest, TripPlan } from "./types";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }

  /** The provider asked us to come back shortly (weather per-minute quota). */
  get retryable(): boolean {
    return this.status === 503;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection and try again.");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new ApiError(describeError(data, resp.status), resp.status);
  return data as T;
}

function describeError(data: unknown, status: number): string {
  if (data && typeof data === "object") {
    if ("error" in data && typeof data.error === "string") return data.error;
    // DRF validation errors: { field: ["message"] } possibly nested.
    const first = Object.entries(data as Record<string, unknown>)[0];
    if (first) {
      const [field, msg] = first;
      const text = Array.isArray(msg) ? msg[0] : typeof msg === "object" ? Object.values(msg ?? {})[0] : msg;
      return `${field.replace(/_/g, " ")}: ${String(text)}`;
    }
  }
  return `Request failed (HTTP ${status})`;
}

export const api = {
  geocode: (q: string, signal?: AbortSignal) =>
    request<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.results),
  plan: (body: PlanRequest) => request<TripPlan>("/api/trips/plan", { method: "POST", body: JSON.stringify(body) }),
  heatmap: (points: LonLat[], departure: string, load_lb: number) =>
    request<Heatmap>("/api/trips/heatmap", {
      method: "POST",
      body: JSON.stringify({ points, departure, load_lb }),
    }),
};
