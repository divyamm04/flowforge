"use client";

import { Pause, Play } from "lucide-react";
import { SPEEDS, pauseReplay, playReplay, seekReplay, setReplaySpeed, useReplay } from "./replay";

/** Play, scrub and change speed for a replayed run. Shown inside the run bar. */
export function ReplayControls() {
  const { playing, position, duration, speed } = useReplay();
  return (
    <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-xs">
      <button
        onClick={playing ? pauseReplay : playReplay}
        aria-label={playing ? "Pause the replay" : "Play the replay"}
        className="rounded-md p-1 text-text hover:bg-raised"
      >
        {playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
      </button>
      <input
        type="range"
        aria-label="Replay position"
        min={0}
        max={duration || 0}
        step={0.01}
        value={position}
        onChange={(e) => {
          pauseReplay();
          seekReplay(Number(e.target.value));
        }}
        className="min-w-0 flex-1 accent-[var(--accent)]"
      />
      <span className="w-24 text-right text-muted tabular-nums">
        {position.toFixed(1)}s / {duration.toFixed(1)}s
      </span>
      <div role="group" aria-label="Replay speed" className="flex gap-0.5">
        {SPEEDS.map((s) => (
          <button
            key={s}
            onClick={() => setReplaySpeed(s)}
            aria-pressed={speed === s}
            className={`rounded px-1.5 py-0.5 tabular-nums ${
              speed === s ? "bg-accent text-on-accent" : "text-muted hover:bg-raised"
            }`}
          >
            {s}×
          </button>
        ))}
      </div>
    </div>
  );
}
