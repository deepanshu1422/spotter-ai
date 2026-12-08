import type { Checkpoint } from "../api/types";
import { fmtTime } from "../lib/format";
import { riskColor, riskLabel } from "../lib/risk";

interface Props {
  checkpoints: Checkpoint[];
  activeIndex: number | null;
  onPick: (cp: Checkpoint) => void;
}

const num = (v: number | null, digits = 0) => (v == null ? "–" : v.toFixed(digits));

export function CheckpointTable({ checkpoints, activeIndex, onPick }: Props) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-50 text-left text-[11px] text-slate-500">
          <tr>
            <th className="px-2 py-1.5 font-medium">Mile</th>
            <th className="px-2 py-1.5 font-medium">ETA</th>
            <th className="px-2 py-1.5 text-right font-medium">Wind</th>
            <th className="px-2 py-1.5 text-right font-medium">Rain</th>
            <th className="px-2 py-1.5 text-right font-medium">Snow</th>
            <th className="px-2 py-1.5 font-medium">Risk</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.map((cp) => (
            <tr
              key={cp.index}
              onClick={() => onPick(cp)}
              className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${activeIndex === cp.index ? "bg-brand-soft" : ""}`}
            >
              <td className="px-2 py-1.5 tabular-nums">{Math.round(cp.mile)}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">{fmtTime(cp.eta)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{num(cp.wind_mph)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{num(cp.rain_in_hr, 2)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{num(cp.snow_in_hr, 2)}</td>
              <td className="px-2 py-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full" style={{ background: riskColor(cp.level) }} />
                  {riskLabel(cp.level)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-slate-100 px-2 py-1.5 text-[11px] text-slate-400">Wind mph · rain and snow in/hr at the truck's ETA</p>
    </div>
  );
}
