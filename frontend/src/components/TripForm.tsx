import { useState } from "react";
import type { Place, PlanRequest } from "../api/types";
import { localTz, nextQuarterHour, toLocalInput } from "../lib/format";
import { PlaceInput } from "./PlaceInput";

export const INTERVALS = [10, 25, 50] as const;
export type Interval = (typeof INTERVALS)[number];

const EXAMPLES: { label: string; origin: Place; destination: Place }[] = [
  {
    label: "Denver → Chicago",
    origin: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
    destination: { label: "Chicago, IL", lat: 41.8781, lon: -87.6298 },
  },
  {
    label: "Seattle → Salt Lake City",
    origin: { label: "Seattle, WA", lat: 47.6062, lon: -122.3321 },
    destination: { label: "Salt Lake City, UT", lat: 40.7608, lon: -111.891 },
  },
  {
    label: "Seattle → Billings",
    origin: { label: "Seattle, WA", lat: 47.6062, lon: -122.3321 },
    destination: { label: "Billings, MT", lat: 45.7833, lon: -108.5007 },
  },
  {
    label: "Dallas → Atlanta",
    origin: { label: "Dallas, TX", lat: 32.7767, lon: -96.797 },
    destination: { label: "Atlanta, GA", lat: 33.749, lon: -84.388 },
  },
];

export interface FormState {
  origin: Place | null;
  destination: Place | null;
  departureLocal: string;
  loadLb: string;
  interval: Interval;
  hos: boolean;
}

export function initialForm(): FormState {
  return {
    origin: EXAMPLES[0].origin,
    destination: EXAMPLES[0].destination,
    departureLocal: toLocalInput(nextQuarterHour()),
    loadLb: "38000",
    interval: 25,
    hos: true,
  };
}

export function toRequest(form: FormState): PlanRequest | string {
  if (!form.origin) return "Pick an origin from the suggestions.";
  if (!form.destination) return "Pick a destination from the suggestions.";
  const load = Number(form.loadLb);
  if (!Number.isFinite(load) || load < 0 || load > 200_000) return "Load weight must be between 0 and 200,000 lb.";
  const departure = new Date(form.departureLocal);
  if (Number.isNaN(departure.getTime())) return "Enter a departure date and time.";
  return {
    origin: form.origin,
    destination: form.destination,
    departure: departure.toISOString(),
    load_lb: load,
    interval_mi: form.interval,
    hours_of_service: form.hos,
  };
}

interface Props {
  form: FormState;
  onChange: (form: FormState) => void;
  onSubmit: (form: FormState) => void;
  loading: boolean;
}

export function TripForm({ form, onChange, onSubmit, loading }: Props) {
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => onChange({ ...form, [key]: value });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const req = toRequest(form);
        setError(typeof req === "string" ? req : null);
        if (typeof req !== "string") onSubmit(form);
      }}
    >
      <PlaceInput label="Origin" marker="A" value={form.origin} onChange={(p) => set("origin", p)} placeholder="City or address" />
      <PlaceInput
        label="Destination"
        marker="B"
        value={form.destination}
        onChange={(p) => set("destination", p)}
        placeholder="City or address"
      />
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <button
            key={ex.label}
            type="button"
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:border-brand hover:text-brand"
            onClick={() => onChange({ ...form, origin: ex.origin, destination: ex.destination })}
          >
            {ex.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-[1fr_8.5rem] gap-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="departure">
            Departure ({localTz})
          </label>
          <input
            id="departure"
            type="datetime-local"
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm shadow-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            value={form.departureLocal}
            onChange={(e) => set("departureLocal", e.target.value)}
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="load">
            Load (lb)
          </label>
          <input
            id="load"
            type="number"
            inputMode="numeric"
            min={0}
            max={200000}
            step={500}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm shadow-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            value={form.loadLb}
            onChange={(e) => set("loadLb", e.target.value)}
            required
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-500">Weather every</span>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm" role="radiogroup">
            {INTERVALS.map((mi) => (
              <button
                key={mi}
                type="button"
                role="radio"
                aria-checked={form.interval === mi}
                className={`rounded-md px-3 py-1 text-sm transition-colors ${
                  form.interval === mi ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
                onClick={() => set("interval", mi)}
              >
                {mi} mi
              </button>
            ))}
          </div>
        </div>
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-slate-600" title="30-min break after 8 h driving, 10-h reset after 11 h">
          <input type="checkbox" className="accent-brand" checked={form.hos} onChange={(e) => set("hos", e.target.checked)} />
          Hours-of-service stops
        </label>
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <button
        type="submit"
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand/90 disabled:opacity-60"
      >
        {loading && <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
        {loading ? "Checking routes and weather…" : "Find safest route"}
      </button>
    </form>
  );
}
