import type { RiskLevel } from "../api/types";

export const RISK_COLORS = ["#22c55e", "#eab308", "#f97316", "#dc2626", "#7e22ce"] as const;
export const UNKNOWN_COLOR = "#94a3b8";
export const RISK_LABELS = ["Low", "Moderate", "High", "Severe", "No Travel"] as const;

export function riskColor(level: RiskLevel | null | undefined): string {
  return level == null ? UNKNOWN_COLOR : RISK_COLORS[level];
}

export function riskLabel(level: RiskLevel | null | undefined): string {
  return level == null ? "No forecast" : RISK_LABELS[level];
}
