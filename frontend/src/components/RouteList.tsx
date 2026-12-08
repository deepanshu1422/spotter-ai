import type { TripPlan } from "../api/types";
import { fmtDuration, fmtMiles, fmtTime } from "../lib/format";
import { riskColor, riskLabel } from "../lib/risk";
import { RiskStrip } from "./RiskStrip";

interface Props {
  plan: TripPlan;
  selectedId: string;
  hoveredId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

export function RouteList({ plan, selectedId, hoveredId, onSelect, onHover }: Props) {
  const fastest = Math.min(...plan.routes.map((r) => r.total_s));
  return (
    <ul className="divide-y divide-line border-y border-line">
      {plan.routes.map((route) => {
        const s = route.summary;
        const recommended = route.id === plan.recommended_id;
        const selected = route.id === selectedId;
        const extra = route.total_s - fastest;
        const rests = route.stops.filter((x) => x.kind === "rest").length;
        return (
          <li key={route.id}>
            <button
              type="button"
              onClick={() => onSelect(route.id)}
              onMouseEnter={() => onHover(route.id)}
              onMouseLeave={() => onHover(null)}
              aria-pressed={selected}
              className={`relative w-full px-4 py-3 text-left transition-colors ${
                selected ? "bg-white" : hoveredId === route.id ? "bg-white/60" : ""
              }`}
            >
              {selected && <span className="absolute inset-y-0 left-0 w-[3px] bg-accent" />}
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-[4px] font-mono text-[13px] font-medium ${
                    selected ? "bg-accent text-white" : "border border-line bg-white text-ink"
                  }`}
                >
                  {route.label.slice(-1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-[15px] font-medium tabular-nums">{fmtDuration(route.total_s)}</span>
                    <span className="font-mono text-xs text-muted tabular-nums">
                      {fmtMiles(route.distance_mi)} · arr {fmtTime(route.arrival)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                    {recommended ? <span className="font-semibold text-accent">Recommended</span> : <span>+{fmtDuration(extra)}</span>}
                    <span aria-hidden>·</span>
                    <span>
                      worst{" "}
                      <span className="font-medium" style={{ color: riskColor(s.max_level) }}>
                        {riskLabel(s.max_level).toLowerCase()}
                      </span>
                    </span>
                    {rests > 0 && (
                      <>
                        <span aria-hidden>·</span>
                        <span>
                          {rests} rest{rests > 1 ? "s" : ""}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 pl-[34px]">
                <RiskStrip route={route} />
                <dl className="mt-1 grid grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
                  <Metric label="severe+" value={s.severe_plus_mi} color={s.severe_plus_mi > 0 ? "text-risk-3" : ""} />
                  <Metric label="high" value={s.high_mi} color={s.high_mi > 0 ? "text-risk-2" : ""} />
                  <Metric label="no travel" value={s.no_travel_mi} color={s.no_travel_mi > 0 ? "text-risk-4" : ""} />
                  <div>
                    <dt className="text-muted">avg risk</dt>
                    <dd className="text-ink">{s.avg_risk == null ? "–" : s.avg_risk.toFixed(2)}</dd>
                  </div>
                </dl>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Metric({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className={color || "text-ink"}>{Math.round(value)} mi</dd>
    </div>
  );
}
