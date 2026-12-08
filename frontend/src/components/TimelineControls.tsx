import { useEffect, useRef } from "react";
import { fmtTime } from "../lib/format";
import type { HeatMetric } from "./MapView";

const METRICS: { id: HeatMetric; label: string }[] = [
  { id: "risk", label: "Risk" },
  { id: "wind", label: "Wind" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
];
const MAX_HOUR = 48;
const PLAY_HOURS_PER_SECOND = 3;

interface Props {
  departure: string;
  hour: number;
  onHour: (h: number) => void;
  playing: boolean;
  onPlaying: (p: boolean) => void;
  metric: HeatMetric;
  onMetric: (m: HeatMetric) => void;
  showHeatmap: boolean;
  onShowHeatmap: (v: boolean) => void;
  heatmapStatus: "loading" | "error" | "ready";
  truckNote: string | null;
}

export function TimelineControls(p: Props) {
  usePlayback(p.playing, p.hour, p.onHour, () => p.onPlaying(false));
  const at = new Date(new Date(p.departure).getTime() + p.hour * 3600_000);

  return (
    <div className="pointer-events-auto rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!p.playing && p.hour >= MAX_HOUR) p.onHour(0);
              p.onPlaying(!p.playing);
            }}
            className="grid size-8 place-items-center rounded-full bg-brand text-white shadow hover:bg-brand/90"
            aria-label={p.playing ? "Pause" : "Play forecast"}
          >
            {p.playing ? (
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
                <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
                <path d="M7 4l13 8-13 8z" />
              </svg>
            )}
          </button>
          <div className="leading-tight">
            <div className="text-sm font-semibold tabular-nums">
              +{p.hour.toFixed(p.hour % 1 ? 1 : 0)} h · {fmtTime(at)}
            </div>
            <div className="text-[11px] text-slate-500">{p.truckNote ?? "Forecast hours after departure"}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5" role="radiogroup" aria-label="Heatmap layer">
            {METRICS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={p.metric === m.id}
                disabled={!p.showHeatmap}
                onClick={() => p.onMetric(m.id)}
                className={`rounded-md px-2 py-0.5 text-xs transition-colors disabled:opacity-40 ${
                  p.metric === m.id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" className="accent-brand" checked={p.showHeatmap} onChange={(e) => p.onShowHeatmap(e.target.checked)} />
            Heatmap
            {p.heatmapStatus === "loading" && <span className="size-3 animate-spin rounded-full border-2 border-slate-300 border-t-brand" />}
            {p.heatmapStatus === "error" && <span className="text-red-600">failed</span>}
          </label>
        </div>
      </div>
      <input
        type="range"
        className="timeline mt-2 w-full"
        min={0}
        max={MAX_HOUR}
        step={0.1}
        value={p.hour}
        onChange={(e) => {
          p.onPlaying(false);
          p.onHour(Number(e.target.value));
        }}
        aria-label="Forecast hour"
      />
      <div className="flex justify-between text-[10px] text-slate-400 tabular-nums">
        {[0, 12, 24, 36, 48].map((h) => (
          <span key={h}>+{h}h</span>
        ))}
      </div>
    </div>
  );
}

/** Advance the slider with requestAnimationFrame while playing (frame-rate independent). */
function usePlayback(playing: boolean, hour: number, onHour: (h: number) => void, onEnd: () => void) {
  const hourRef = useRef(hour);
  hourRef.current = hour;
  const cb = useRef({ onHour, onEnd });
  cb.current = { onHour, onEnd };

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = Math.min(MAX_HOUR, hourRef.current + ((now - last) / 1000) * PLAY_HOURS_PER_SECOND);
      last = now;
      cb.current.onHour(next);
      if (next >= MAX_HOUR) cb.current.onEnd();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}
