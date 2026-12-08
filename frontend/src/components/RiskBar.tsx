import type { RouteSummary } from "../api/types";
import { RISK_COLORS, RISK_LABELS, UNKNOWN_COLOR } from "../lib/risk";

/** Stacked bar: share of the route's miles at each risk level. */
export function RiskBar({ summary }: { summary: RouteSummary }) {
  const parts: { color: string; label: string; mi: number }[] = [0, 1, 2, 3, 4].map((lvl) => ({
    color: RISK_COLORS[lvl],
    label: RISK_LABELS[lvl],
    mi: summary.miles_by_level[String(lvl) as "0"],
  }));
  parts.push({ color: UNKNOWN_COLOR, label: "No forecast", mi: summary.unknown_mi });
  const total = parts.reduce((s, p) => s + p.mi, 0) || 1;
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-label="Miles by risk level">
      {parts
        .filter((p) => p.mi > 0)
        .map((p) => (
          <div
            key={p.label}
            title={`${p.label}: ${Math.round(p.mi)} mi`}
            style={{ width: `${(p.mi / total) * 100}%`, background: p.color }}
          />
        ))}
    </div>
  );
}
