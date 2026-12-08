import { RISK_COLORS, RISK_LABELS } from "../lib/risk";

export function Legend({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
      {RISK_LABELS.map((label, i) => (
        <span key={label} className="inline-flex items-center gap-1">
          <span className="h-2 w-3 rounded-[1px]" style={{ background: RISK_COLORS[i] }} />
          {compact ? label.replace("No Travel", "No travel") : label}
        </span>
      ))}
    </div>
  );
}
