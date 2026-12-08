import type { RiskLevel } from "../api/types";

// Keep in sync with --color-risk-* in index.css.
export const RISK_COLORS = ["#4a9d5b", "#d4a017", "#e07020", "#c0392b", "#5b2a86"] as const;
export const UNKNOWN_COLOR = "#a3a7ad";
export const RISK_LABELS = ["Low", "Moderate", "High", "Severe", "No Travel"] as const;

export function riskColor(level: RiskLevel | null | undefined): string {
  return level == null ? UNKNOWN_COLOR : RISK_COLORS[level];
}

export function riskLabel(level: RiskLevel | null | undefined): string {
  return level == null ? "No forecast" : RISK_LABELS[level];
}
