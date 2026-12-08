import type { TripPlan } from "../api/types";
import { fmtDuration, fmtMiles, fmtTime } from "../lib/format";
import { riskColor, riskLabel } from "../lib/risk";
import { RiskBar } from "./RiskBar";

interface Props {
  plan: TripPlan;
  selectedId: string;
  hoveredId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

export function RouteCards({ plan, selectedId, hoveredId, onSelect, onHover }: Props) {
  const fastest = Math.min(...plan.routes.map((r) => r.total_s));
  return (
    <div className="space-y-2">
      {plan.routes.map((route) => {
        const s = route.summary;
        const recommended = route.id === plan.recommended_id;
        const selected = route.id === selectedId;
        const extra = route.total_s - fastest;
        return (
          <button
            key={route.id}
            type="button"
            onClick={() => onSelect(route.id)}
            onMouseEnter={() => onHover(route.id)}
            onMouseLeave={() => onHover(null)}
            className={`w-full rounded-xl border bg-white p-3 text-left shadow-sm transition ${
              selected ? "border-brand ring-2 ring-brand/20" : hoveredId === route.id ? "border-slate-300" : "border-slate-200"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{route.label}</span>
                {recommended && (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Recommended
                  </span>
                )}
              </div>
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
                style={{ background: riskColor(s.max_level) }}
                title="Worst checkpoint on this route"
              >
                Worst: {riskLabel(s.max_level)}
              </span>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <Stat label="Distance" value={fmtMiles(route.distance_mi)} />
              <Stat
                label="Travel time"
                value={fmtDuration(route.total_s)}
                hint={extra > 60 ? `+${fmtDuration(extra)}` : "fastest"}
              />
              <Stat label="Arrives" value={fmtTime(route.arrival)} />
            </div>

            <div className="mt-2.5">
              <RiskBar summary={s} />
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                <span>
                  <b className="text-risk-3">{Math.round(s.severe_plus_mi)}</b> mi Severe+
                </span>
                <span>
                  <b className="text-risk-2">{Math.round(s.high_mi)}</b> mi High
                </span>
                {s.no_travel_mi > 0 && (
                  <span>
                    <b className="text-risk-4">{Math.round(s.no_travel_mi)}</b> mi No Travel
                  </span>
                )}
                <span>avg risk {s.avg_risk == null ? "–" : s.avg_risk.toFixed(2)}</span>
                {s.unknown_mi > 0 && <span className="text-slate-400">{Math.round(s.unknown_mi)} mi no forecast</span>}
              </div>
            </div>
            {route.stops.length > 0 && (
              <p className="mt-1.5 text-[11px] text-slate-500">
                Drive {fmtDuration(route.drive_s)} + {route.stops.filter((x) => x.kind === "rest").length} rest,{" "}
                {route.stops.filter((x) => x.kind === "break").length} break
              </p>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <div className="text-slate-500">{label}</div>
      <div className="font-medium">{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}
