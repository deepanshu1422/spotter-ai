import { RISK_COLORS, RISK_LABELS } from "../lib/risk";

export function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
      {RISK_LABELS.map((label, i) => (
        <span key={label} className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-full" style={{ background: RISK_COLORS[i] }} />
          {label}
        </span>
      ))}
    </div>
  );
}
