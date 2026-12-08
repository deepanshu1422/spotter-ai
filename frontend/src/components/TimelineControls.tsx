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
  heatmapStatus: "loading" | "retrying" | "error" | "ready";
  truckNote: string | null;
  /** Rendered in the page flow (phones) rather than floating over the map. */
  inline?: boolean;
}

export function TimelineControls(p: Props) {
  usePlayback(p.playing, p.hour, p.onHour, () => p.onPlaying(false));
  const dep = new Date(p.departure).getTime();
  const at = new Date(dep + p.hour * 3600_000);
  // Day boundaries inside the 48 h window, as slider positions.
  const midnights: { h: number; label: string }[] = [];
  const first = new Date(dep);
  first.setHours(24, 0, 0, 0);
  for (let t = first.getTime(); t < dep + MAX_HOUR * 3600_000; t += 86_400_000) {
    const h = (t - dep) / 3600_000;
    if (h > 4 && h < MAX_HOUR - 4) midnights.push({ h, label: new Date(t).toLocaleDateString(undefined, { weekday: "short" }) });
  }

  return (
    <div
      className={
        p.inline
          ? "px-1.5 pt-1"
          : "pointer-events-auto rounded-lg border border-line bg-white/95 px-3 pt-2.5 pb-1.5 shadow-[0_8px_30px_rgb(28_31_35/0.16)] backdrop-blur"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (!p.playing && p.hour >= MAX_HOUR) p.onHour(0);
              p.onPlaying(!p.playing);
            }}
            className="grid size-9 place-items-center rounded-md bg-ink text-white hover:bg-black sm:size-8"
            aria-label={p.playing ? "Pause" : "Play forecast"}
          >
            {p.playing ? (
              <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor">
                <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor">
                <path d="M7 4l13 8-13 8z" />
              </svg>
            )}
          </button>
          <div className="leading-tight">
            <div className="font-mono text-[13px] font-medium tabular-nums">
              {fmtTime(at)} <span className="text-muted">· T+{p.hour.toFixed(1).replace(/\.0$/, "")}h</span>
            </div>
            <div className="text-[11px] text-muted">{p.truckNote ?? "Hours after departure"}</div>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="inline-flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label="Weather layer">
            {METRICS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={p.metric === m.id}
                disabled={!p.showHeatmap}
                onClick={() => p.onMetric(m.id)}
                className={`border-l border-line px-2.5 py-1.5 text-xs first:border-l-0 sm:px-2 sm:py-1 disabled:opacity-40 ${
                  p.metric === m.id ? "bg-ink text-white" : "text-ink hover:bg-paper"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" className="accent-accent" checked={p.showHeatmap} onChange={(e) => p.onShowHeatmap(e.target.checked)} />
            Weather layer
            {p.heatmapStatus === "loading" && <span className="size-3 animate-spin rounded-full border-2 border-line border-t-accent" />}
            {p.heatmapStatus === "retrying" && <span className="text-muted">provider busy, retrying…</span>}
            {p.heatmapStatus === "error" && <span className="text-risk-3">unavailable</span>}
          </label>
        </div>
      </div>
      <div className="relative mt-1">
        <input
          type="range"
          className="timeline relative z-10 w-full"
          min={0}
          max={MAX_HOUR}
          step={0.1}
          value={p.hour}
          onChange={(e) => {
            p.onPlaying(false);
            p.onHour(Number(e.target.value));
          }}
          aria-label="Forecast hour"
          aria-valuetext={fmtTime(at)}
        />
        <div className="relative h-4 font-mono text-[10px] text-muted">
          {midnights.map((m) => (
            <span key={m.h} className="absolute -translate-x-1/2" style={{ left: `${(m.h / MAX_HOUR) * 100}%` }}>
              <span className="absolute -top-[13px] left-1/2 h-1.5 w-px bg-muted/50" />
              {m.label}
            </span>
          ))}
          <span className="absolute right-0">+48h</span>
          <span className="absolute left-0">depart</span>
        </div>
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
