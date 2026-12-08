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
    <table className="w-full font-mono text-[12px] tabular-nums">
      <thead className="text-left text-[10.5px] tracking-wide text-muted uppercase">
        <tr className="border-b border-line">
          <th className="py-1.5 pr-2 pl-4 font-normal">mi</th>
          <th className="py-1.5 pr-2 font-normal">eta</th>
          <th className="py-1.5 pr-2 text-right font-normal">wind</th>
          <th className="py-1.5 pr-2 text-right font-normal">rain</th>
          <th className="py-1.5 pr-2 text-right font-normal">snow</th>
          <th className="py-1.5 pr-4 font-normal">risk</th>
        </tr>
      </thead>
      <tbody>
        {checkpoints.map((cp) => {
          const active = activeIndex === cp.index;
          return (
            <tr
              key={cp.index}
              onClick={() => onPick(cp)}
              className={`cursor-pointer border-b border-line/70 ${active ? "bg-white" : "hover:bg-white/70"}`}
              style={{ boxShadow: `inset 3px 0 0 ${riskColor(cp.level)}` }}
            >
              <td className="py-1.5 pr-2 pl-4">{Math.round(cp.mile)}</td>
              <td className="py-1.5 pr-2 whitespace-nowrap">{fmtTime(cp.eta)}</td>
              <td className="py-1.5 pr-2 text-right">{num(cp.wind_mph)}</td>
              <td className="py-1.5 pr-2 text-right">{num(cp.rain_in_hr, 2)}</td>
              <td className="py-1.5 pr-2 text-right">{num(cp.snow_in_hr, 2)}</td>
              <td className="py-1.5 pr-4 font-sans whitespace-nowrap" style={{ color: cp.level != null && cp.level > 0 ? riskColor(cp.level) : undefined }}>
                {riskLabel(cp.level)}
              </td>
            </tr>
          );
        })}
      </tbody>
      <caption className="caption-bottom px-4 pt-2 text-left font-sans text-[11px] text-muted">
        Wind in mph, rain and snow in in/hr, at the time the truck reaches each point. Click a row to find it on the map.
      </caption>
    </table>
  );
}
