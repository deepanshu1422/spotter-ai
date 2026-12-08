import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "./api/client";
import type { Checkpoint, TripPlan } from "./api/types";
import { CheckpointTable } from "./components/CheckpointTable";
import { Legend } from "./components/Legend";
import { type HeatMetric, MapView } from "./components/MapView";
import { RouteCards } from "./components/RouteCards";
import { TimelineControls } from "./components/TimelineControls";
import { type FormState, initialForm, toRequest, TripForm } from "./components/TripForm";
import { toLocalInput } from "./lib/format";
import { cumulativeMiles, truckAt } from "./lib/timeline";

export default function App() {
  const [form, setForm] = useState<FormState>(initialForm);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusCp, setFocusCp] = useState<Checkpoint | null>(null);
  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [metric, setMetric] = useState<HeatMetric>("risk");
  const [showHeatmap, setShowHeatmap] = useState(true);

  const planMutation = useMutation({
    mutationFn: api.plan,
    onSuccess: (plan) => {
      setSelectedId(plan.recommended_id);
      setFocusCp(null);
      setHour(0);
    },
  });
  const plan: TripPlan | undefined = planMutation.data;

  const heatmapQuery = useQuery({
    queryKey: ["heatmap", plan?.departure, plan?.load_lb, plan?.corridor],
    queryFn: () => api.heatmap(plan!.corridor, plan!.departure, plan!.load_lb),
    enabled: !!plan,
    staleTime: 10 * 60_000,
  });

  const submit = (f: FormState) => {
    const req = toRequest(f);
    if (typeof req !== "string") planMutation.mutate(req);
  };

  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null;
  const cum = useMemo(() => (selected ? cumulativeMiles(selected.geometry) : []), [selected]);
  const truck = selected ? truckAt(selected, hour * 3600, cum) : null;
  const truckNote = truck && selected ? describeTruck(truck.status, truck.mile, selected.label) : null;

  return (
    <div className="flex h-full flex-col lg:flex-row">
      <aside className="z-10 flex max-h-[55vh] w-full shrink-0 flex-col border-slate-200 bg-slate-50 lg:max-h-none lg:w-[420px] lg:border-r">
        <header className="flex items-center gap-2.5 border-b border-slate-200 bg-brand px-4 py-3 text-white">
          <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
            <rect width="32" height="32" rx="7" fill="#ffffff22" />
            <path d="M6 20h14V11H6zM20 14h4l3 3v3h-7z" fill="#fff" />
            <circle cx="10" cy="22" r="2.4" fill="#f97316" />
            <circle cx="23" cy="22" r="2.4" fill="#f97316" />
          </svg>
          <div>
            <h1 className="text-[15px] leading-tight font-semibold">Weather-Aware Truck Routing</h1>
            <p className="text-[11px] text-white/70">Safest route by weather, load and travel time</p>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <TripForm
            form={form}
            onChange={(next) => {
              setForm(next);
              // Re-sample instantly when only the interval changes on an existing plan.
              if (plan && next.interval !== form.interval) submit(next);
            }}
            onSubmit={submit}
            loading={planMutation.isPending}
          />

          {planMutation.isError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{planMutation.error.message}</div>
          )}

          {planMutation.isPending && !plan && <Skeleton />}

          {plan && (
            <section className={`space-y-3 transition-opacity ${planMutation.isPending ? "opacity-50" : ""}`}>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <div className="mb-0.5 text-xs font-semibold tracking-wide text-emerald-700 uppercase">Why this route</div>
                {plan.rationale}
              </div>

              {plan.delay_suggestion && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <div className="mb-0.5 text-xs font-semibold tracking-wide text-amber-700 uppercase">Consider waiting</div>
                  {plan.delay_suggestion.message}
                  {plan.delay_suggestion.delay_hours != null && (
                    <button
                      type="button"
                      className="mt-2 block rounded-md bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                      onClick={() => {
                        const later = new Date(new Date(plan.departure).getTime() + plan.delay_suggestion!.delay_hours! * 3600_000);
                        const next = { ...form, departureLocal: toLocalInput(later) };
                        setForm(next);
                        submit(next);
                      }}
                    >
                      Re-plan departing {plan.delay_suggestion.delay_hours} h later
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Route options</h2>
                <Legend />
              </div>
              <RouteCards plan={plan} selectedId={selectedId ?? ""} hoveredId={hoveredId} onSelect={setSelectedId} onHover={setHoveredId} />

              {selected && (
                <div>
                  <h2 className="mb-1.5 text-sm font-semibold">
                    {selected.label} checkpoints <span className="font-normal text-slate-500">(every {plan.interval_mi} mi)</span>
                  </h2>
                  <CheckpointTable checkpoints={selected.checkpoints} activeIndex={focusCp?.index ?? null} onPick={setFocusCp} />
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                Routing: {plan.provider === "osrm-car" ? "OSRM (car profile fallback)" : "OpenRouteService HGV"} · Weather: Open-Meteo
              </p>
            </section>
          )}
        </div>
      </aside>

      <main className="relative min-h-[45vh] flex-1">
        <MapView
          plan={plan ?? null}
          heatmap={heatmapQuery.data ?? null}
          selectedId={selectedId}
          hoveredId={hoveredId}
          hour={hour}
          metric={metric}
          showHeatmap={showHeatmap}
          focusCheckpoint={focusCp}
          onSelectRoute={setSelectedId}
          onHoverRoute={setHoveredId}
        />
        {plan ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-8 mx-auto max-w-2xl">
            <TimelineControls
              departure={plan.departure}
              hour={hour}
              onHour={setHour}
              playing={playing}
              onPlaying={setPlaying}
              metric={metric}
              onMetric={setMetric}
              showHeatmap={showHeatmap}
              onShowHeatmap={setShowHeatmap}
              heatmapStatus={heatmapQuery.isError ? "error" : heatmapQuery.isFetching ? "loading" : "ready"}
              truckNote={truckNote}
            />
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 mx-auto max-w-md rounded-xl bg-white/95 p-3 text-center text-sm text-slate-600 shadow-lg">
            Enter a trip to compare three truck routes by weather risk at the truck's arrival time.
          </div>
        )}
      </main>
    </div>
  );
}

function describeTruck(status: string, mile: number, label: string): string {
  switch (status) {
    case "not-departed":
      return `${label}: at origin`;
    case "arrived":
      return `${label}: arrived`;
    case "rest":
      return `${label}: 10-h rest at mile ${Math.round(mile)}`;
    case "break":
      return `${label}: 30-min break at mile ${Math.round(mile)}`;
    default:
      return `${label}: truck at mile ${Math.round(mile)}`;
  }
}

function Skeleton() {
  return (
    <div className="space-y-2">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-200/70" />
      ))}
    </div>
  );
}
