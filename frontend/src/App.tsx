import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api/client";
import type { Checkpoint, TripPlan } from "./api/types";
import { CheckpointTable } from "./components/CheckpointTable";
import { Legend } from "./components/Legend";
import { type HeatMetric, MapView } from "./components/MapView";
import { RouteList } from "./components/RouteList";
import { TimelineControls } from "./components/TimelineControls";
import { type FormState, initialForm, toRequest, TripForm } from "./components/TripForm";
import { DESKTOP_QUERY, useMediaQuery } from "./hooks/useMediaQuery";
import { fmtTime, toLocalInput } from "./lib/format";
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
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  // On phones the trip form folds into a one-line summary once there is a result to look at.
  const [editingTrip, setEditingTrip] = useState(false);

  const planMutation = useMutation({
    mutationFn: api.plan,
    onSuccess: (plan) => {
      setEditingTrip(false);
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
    // The weather provider has a per-minute quota; when it says "busy", wait it out and retry.
    retry: (count, err) => (err instanceof ApiError && err.retryable ? count < 4 : count < 1),
    retryDelay: (_count, err) => (err instanceof ApiError && err.retryable ? 30_000 : 2_000),
  });
  const heatmapStatus = heatmapQuery.isSuccess
    ? "ready"
    : heatmapQuery.failureCount > 0 && heatmapQuery.isFetching
      ? "retrying"
      : heatmapQuery.isError
        ? "error"
        : "loading";

  const submit = (f: FormState) => {
    const req = toRequest(f);
    if (typeof req !== "string") planMutation.mutate(req);
  };

  // Open on a real plan (the prefilled example) so the map is never an empty canvas.
  const autoPlanned = useRef(false);
  useEffect(() => {
    if (autoPlanned.current) return;
    autoPlanned.current = true;
    submit(form);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null;
  const cum = useMemo(() => (selected ? cumulativeMiles(selected.geometry) : []), [selected]);
  const truck = selected ? truckAt(selected, hour * 3600, cum) : null;
  const truckNote = truck && selected ? describeTruck(truck.status, truck.mile, selected.label) : null;

  const timeline = plan ? (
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
      heatmapStatus={heatmapStatus}
      truckNote={truckNote}
      inline={!isDesktop}
    />
  ) : null;

  const recommended = plan?.routes.find((r) => r.id === plan.recommended_id);
  const delay = plan?.delay_suggestion;

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:flex-row">
      <aside className="z-10 order-4 flex w-full shrink-0 flex-col border-line bg-paper lg:order-none lg:w-[400px] lg:border-r">
        <header className="hidden items-baseline justify-between border-b border-line px-4 pt-3.5 pb-3 lg:flex">
          <div className="flex items-center gap-2">
            <Mark />
            <span className="text-[17px] font-semibold tracking-tight">Stormline</span>
          </div>
          <span className="text-[11px] text-muted">truck route weather</span>
        </header>

        <div className="flex-1 lg:overflow-y-auto">
          <Section
            n="01"
            title="Trip"
            aside={
              !isDesktop && plan && editingTrip ? (
                <button type="button" className="text-xs font-medium text-accent" onClick={() => setEditingTrip(false)}>
                  Cancel
                </button>
              ) : null
            }
          >
            {!isDesktop && plan && !editingTrip ? (
              <TripSummary form={form} loading={planMutation.isPending} onEdit={() => setEditingTrip(true)} />
            ) : (
            <TripForm
              form={form}
              onChange={(next) => {
                setForm(next);
                // Re-sample right away when only the spacing changes on an existing plan (forecasts are cached).
                if (plan && next.interval !== form.interval) submit(next);
              }}
              onSubmit={submit}
              loading={planMutation.isPending}
            />
            )}
            {planMutation.isError && (
              <p className="mt-3 border-l-2 border-risk-3 pl-2 text-sm text-risk-3">{planMutation.error.message}</p>
            )}
          </Section>

          {planMutation.isPending && !plan && <Placeholder />}

          {plan && recommended && (
            <div className={`transition-opacity ${planMutation.isPending ? "opacity-40" : ""}`}>
              <Section n="02" title="Recommendation">
                <p className="text-[19px] leading-snug font-semibold tracking-tight">
                  Take {recommended.label}
                  <span className="font-normal text-muted">, arriving {fmtTime(recommended.arrival)}.</span>
                </p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink/85">{plan.rationale}</p>
                {delay && (
                  <div className="mt-3 border-l-2 border-risk-1 pl-2.5 text-[13px] leading-relaxed">
                    <span className="font-medium">Worth waiting?</span> {delay.message}
                    {delay.delay_hours != null && (
                      <button
                        type="button"
                        className="ml-1 font-medium text-accent underline underline-offset-2"
                        onClick={() => {
                          const later = new Date(new Date(plan.departure).getTime() + delay.delay_hours! * 3600_000);
                          const next = { ...form, departureLocal: toLocalInput(later) };
                          setForm(next);
                          submit(next);
                        }}
                      >
                        Re-plan +{delay.delay_hours} h
                      </button>
                    )}
                  </div>
                )}
              </Section>

              <Section n="03" title="Routes" aside={<Legend compact />} flush>
                <RouteList plan={plan} selectedId={selectedId ?? ""} hoveredId={hoveredId} onSelect={setSelectedId} onHover={setHoveredId} />
              </Section>

              {selected && (
                <Section n="04" title={`${selected.label} · every ${plan.interval_mi} mi`} flush>
                  <CheckpointTable checkpoints={selected.checkpoints} activeIndex={focusCp?.index ?? null} onPick={setFocusCp} />
                </Section>
              )}
              <p className="px-4 pt-2 pb-5 text-[11px] text-muted">
                {providerNote(plan)} Forecasts: Open-Meteo.
              </p>
            </div>
          )}
        </div>
      </aside>

      <header className="order-1 flex items-baseline justify-between border-b border-line bg-paper px-4 py-2.5 lg:hidden">
        <div className="flex items-center gap-2">
          <Mark />
          <span className="text-[16px] font-semibold tracking-tight">Stormline</span>
        </div>
        <span className="text-[11px] text-muted">truck route weather</span>
      </header>
      <main className="relative order-2 h-[52svh] min-h-[300px] shrink-0 lg:order-none lg:h-auto lg:flex-1">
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
          isDesktop && (
            <div className="pointer-events-none absolute inset-x-3 bottom-8 mx-auto max-w-2xl">{timeline}</div>
          )
        ) : (
          <div className="pointer-events-none absolute top-4 left-4 max-w-xs rounded-md border border-line bg-white/95 px-3 py-2.5 text-[13px] leading-relaxed shadow-sm">
            {planMutation.isPending ? (
              <span className="flex items-center gap-2">
                <span className="size-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                Finding routes and reading forecasts along them…
              </span>
            ) : (
              "Three truck routes, each checked against the forecast for the hour the truck gets there."
            )}
          </div>
        )}
      </main>
      {/* Phones: the timeline sits under the map instead of covering a third of it. */}
      {plan && !isDesktop && <div className="order-3 border-b border-line bg-paper px-2 py-2">{timeline}</div>}
    </div>
  );
}

function Section({
  n,
  title,
  aside,
  flush = false,
  children,
}: {
  n: string;
  title: string;
  aside?: React.ReactNode;
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-line py-3.5 last:border-b-0">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4">
        <h2 className="eyebrow">
          <span className="mr-1.5 text-ink/40">{n}</span>
          {title}
        </h2>
        {aside}
      </div>
      <div className={flush ? "" : "px-4"}>{children}</div>
    </section>
  );
}

function TripSummary({ form, loading, onEdit }: { form: FormState; loading: boolean; onEdit: () => void }) {
  const dep = form.departureLocal ? fmtTime(new Date(form.departureLocal)) : "";
  const load = Number(form.loadLb).toLocaleString();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-[15px] font-medium">
          {form.origin?.label ?? "?"} <span className="text-muted">→</span> {form.destination?.label ?? "?"}
        </p>
        <p className="mt-0.5 font-mono text-[11.5px] text-muted">
          {dep} · {load} lb · every {form.interval} mi{form.hos ? " · HOS" : ""}
        </p>
      </div>
      {loading ? (
        <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-accent" aria-label="Planning" />
      ) : (
        <button type="button" onClick={onEdit} className="shrink-0 rounded-md border border-line bg-white px-3 py-1.5 text-[13px] font-medium">
          Edit trip
        </button>
      )}
    </div>
  );
}

function Mark() {
  // Three lanes, one interrupted: a road with weather on it.
  return (
    <svg viewBox="0 0 20 20" className="size-[18px]" aria-hidden>
      <rect x="1" y="3" width="18" height="2.6" rx="1" fill="#1d3a5f" />
      <rect x="1" y="8.7" width="7" height="2.6" rx="1" fill="#1d3a5f" />
      <rect x="11" y="8.7" width="8" height="2.6" rx="1" fill="#d9622b" />
      <rect x="1" y="14.4" width="18" height="2.6" rx="1" fill="#1d3a5f" />
    </svg>
  );
}

function providerNote(plan: TripPlan): string {
  const fallback = plan.routes.filter((r) => r.provider.startsWith("osrm"));
  if (fallback.length === 0) return "Routes: OpenRouteService heavy-goods profile (load weight applied).";
  if (fallback.length === plan.routes.length) return "Routes: OSRM car profile (truck routing unavailable right now).";
  return `Routes: OpenRouteService heavy-goods profile; ${fallback.map((r) => r.label).join(", ")} from OSRM (truck-routing quota reached).`;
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

function Placeholder() {
  return (
    <div className="space-y-3 px-4 py-4" aria-busy>
      {[0.9, 0.7, 0.8].map((w, i) => (
        <div key={i} className="space-y-1.5">
          <div className="h-3 animate-pulse rounded-sm bg-line" style={{ width: `${w * 60}%` }} />
          <div className="h-2 animate-pulse rounded-sm bg-line/70" />
        </div>
      ))}
    </div>
  );
}
