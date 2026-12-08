import type { RouteOption } from "../api/types";
import { riskColor, riskLabel } from "../lib/risk";

/**
 * The route laid out left-to-right by mileage, coloured by risk where it happens, with HOS stops
 * as ticks. Shows *where* on the trip the weather is, not just how much of it there is.
 */
export function RiskStrip({ route, height = 8 }: { route: RouteOption; height?: number }) {
  const cps = route.checkpoints;
  const total = cps[cps.length - 1]?.mile || 1;
  return (
    <div className="relative w-full" style={{ height: height + 6 }}>
      <div className="absolute inset-x-0 top-0 flex overflow-hidden rounded-[2px]" style={{ height }}>
        {cps.slice(0, -1).map((cp, k) => {
          const next = cps[k + 1];
          const level = cp.level == null || next.level == null ? null : (Math.max(cp.level, next.level) as 0);
          return (
            <div
              key={cp.index}
              title={`Mile ${Math.round(cp.mile)}–${Math.round(next.mile)}: ${riskLabel(level)}`}
              style={{ width: `${((next.mile - cp.mile) / total) * 100}%`, background: riskColor(level) }}
            />
          );
        })}
      </div>
      {route.stops.map((s) => (
        <div
          key={`${s.kind}-${s.mile}`}
          title={s.kind === "rest" ? `10-h rest, mile ${Math.round(s.mile)}` : `30-min break, mile ${Math.round(s.mile)}`}
          className="absolute top-0 w-px bg-ink"
          style={{ left: `${(s.mile / total) * 100}%`, height: s.kind === "rest" ? height + 6 : height + 2 }}
        />
      ))}
    </div>
  );
}
