export type LonLat = [number, number];

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

/** 0 Low, 1 Moderate, 2 High, 3 Severe, 4 No Travel; null = no forecast. */
export type RiskLevel = 0 | 1 | 2 | 3 | 4;

export interface Checkpoint {
  index: number;
  mile: number;
  lon: number;
  lat: number;
  eta: string;
  drive_hours: number;
  wind_mph: number | null;
  gust_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  level: RiskLevel | null;
  reasons: string[];
}

export interface Stop {
  kind: "break" | "rest";
  mile: number;
  lon: number;
  lat: number;
  start: string;
  duration_s: number;
}

export interface RouteSummary {
  miles_by_level: Record<"0" | "1" | "2" | "3" | "4", number>;
  severe_plus_mi: number;
  high_mi: number;
  no_travel_mi: number;
  unknown_mi: number;
  avg_risk: number | null;
  max_level: RiskLevel | null;
}

export interface RouteOption {
  id: string;
  label: string;
  provider: string;
  distance_mi: number;
  drive_s: number;
  total_s: number;
  arrival: string;
  geometry: LonLat[];
  /** Seconds after departure at each geometry vertex (includes HOS stops). */
  times: number[];
  stops: Stop[];
  checkpoints: Checkpoint[];
  summary: RouteSummary;
}

export interface DelaySuggestion {
  delay_hours: number | null;
  route_id?: string;
  route_label?: string;
  message: string;
}

export interface TripPlan {
  departure: string;
  load_lb: number;
  interval_mi: 10 | 25 | 50;
  hours_of_service: boolean;
  provider: string;
  recommended_id: string;
  rationale: string;
  delay_suggestion: DelaySuggestion | null;
  routes: RouteOption[];
  corridor: LonLat[];
}

export interface PlanRequest {
  origin: Place;
  destination: Place;
  departure: string;
  load_lb: number;
  interval_mi: 10 | 25 | 50;
  hours_of_service: boolean;
}

type Grid = (number | null)[][];

export interface Heatmap {
  hours: string[];
  points: LonLat[];
  risk: Grid;
  wind: Grid;
  rain: Grid;
  snow: Grid;
}
