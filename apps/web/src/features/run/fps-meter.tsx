"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { activeParticles } from "./particles";

const KEY = "flowforge-fps";
const listeners = new Set<() => void>();

function readEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === "1" || new URLSearchParams(location.search).has("fps");
  } catch {
    return false;
  }
}

export function toggleFpsMeter() {
  try {
    localStorage.setItem(KEY, readEnabled() ? "0" : "1");
  } catch {
    // Storage blocked: the meter cannot be remembered, so leave it as it is.
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Frames per second, measured with requestAnimationFrame over half-second windows, plus the
 * slowest window since the last reset and the number of particles in flight. Writes the DOM
 * directly so measuring does not itself cost renders.
 */
export function FpsMeter() {
  const enabled = useSyncExternalStore(subscribe, readEnabled, () => false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    let frames = 0;
    let windowStart = performance.now();
    let low = Infinity;
    const tick = (now: number) => {
      frames++;
      if (now - windowStart >= 500) {
        const fps = (frames * 1000) / (now - windowStart);
        low = Math.min(low, fps);
        if (ref.current)
          ref.current.textContent = `${Math.round(fps)} fps · low ${Math.round(low)} · ${activeParticles()} dots`;
        frames = 0;
        windowStart = now;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [enabled]);
  if (!enabled) return null;
  return (
    <div
      ref={ref}
      data-testid="fps-meter"
      onClick={() => toggleFpsMeter()}
      title="Click to hide"
      className="absolute bottom-3 left-14 z-10 cursor-pointer rounded-md border border-line bg-surface px-2 py-1 font-mono text-xs text-muted"
    >
      – fps
    </div>
  );
}
