/**
 * The replay timeline: a finished run's stored events, played back at their recorded pace.
 *
 * A GSAP timeline as long as the run is the clock. Its timeScale is the speed (0.5x to 4x), and
 * seeking or scrubbing sets its time. On every update the canvas gets the state the run had at
 * timeline.time(): playing forward applies only the events crossed since the last frame (and
 * sends their particles); jumping back rebuilds the state from the start, which is cheap because
 * applyEvent is a pure reducer.
 */
import type { RunEvent } from "@flowforge/shared";
import { gsap } from "gsap";
import { create } from "zustand";
import { applyEvent, IDLE, useRun, type RunState } from "@/stores/run";
import { clearParticles, emitParticles } from "./particles";

export const SPEEDS = [0.5, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

/** Seconds from the run's first event. */
export function relativeTimes(events: RunEvent[]): number[] {
  const first = events[0]?.ts ?? 0;
  return events.map((e) => Math.max(0, e.ts - first));
}

/** How many events happened at or before `seconds` (binary search; times are sorted). */
export function countAt(times: number[], seconds: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= seconds) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * How many events the canvas shows at a moment. The very start shows only the run starting, even
 * when the run's first events share its first timestamp.
 */
export function shownAt(times: number[], seconds: number): number {
  // The end wins: a run so fast that it took no time at all shows its result, not its start.
  if (seconds >= (times.at(-1) ?? 0)) return times.length;
  return seconds <= 0 ? Math.min(1, times.length) : countAt(times, seconds);
}

/** The canvas state after the first `count` events, marked as a replay. */
export function stateAfter(events: RunEvent[], count: number, runId: string): RunState {
  const base: RunState = { ...IDLE, runId, status: "starting", replaying: true };
  return events.slice(0, count).reduce(applyEvent, base);
}

interface ReplayState {
  runId: string | null;
  events: RunEvent[];
  times: number[];
  duration: number;
  playing: boolean;
  speed: Speed;
  /** Seconds into the run; updated a few times a second for the scrubber, not every frame. */
  position: number;
}

export const useReplay = create<ReplayState>(() => ({
  runId: null,
  events: [],
  times: [],
  duration: 0,
  playing: false,
  speed: 1,
  position: 0,
}));

let timeline: gsap.core.Timeline | null = null;
let applied = 0;
let lastReport = 0;

function show(seconds: number, animate: boolean) {
  const { events, times, runId } = useReplay.getState();
  if (!runId) return;
  const count = shownAt(times, seconds);
  if (count >= applied) {
    const crossed = events.slice(applied, count);
    if (crossed.length) {
      useRun.setState((s) => crossed.reduce(applyEvent, s));
      if (animate)
        for (const e of crossed)
          if (e.type === "edge_data" && e.edgeId)
            emitParticles(e.edgeId, typeof e.payload.size === "number" ? e.payload.size : 0);
    }
  } else {
    clearParticles();
    useRun.setState(stateAfter(events, count, runId));
  }
  applied = count;
  const now = performance.now();
  if (now - lastReport > 100 || seconds >= useReplay.getState().duration) {
    lastReport = now;
    useReplay.setState({ position: seconds });
  }
}

/** Loads a run's events and shows its final state, ready to play from the start. */
export function loadReplay(runId: string, events: RunEvent[]) {
  stopReplay();
  const times = relativeTimes(events);
  const duration = times.at(-1) ?? 0;
  useReplay.setState({ runId, events, times, duration, playing: false, position: duration });
  applied = events.length;
  useRun.setState(stateAfter(events, events.length, runId));
  // The timeline is the clock: it lasts as long as the run, and the canvas shows the moment at
  // timeline.time(). Seeking, speed and pause are the timeline's own; no value is tweened.
  timeline = gsap.timeline({
    paused: true,
    onUpdate: () => {
      if (timeline) show(timeline.time(), useReplay.getState().playing);
    },
    onComplete: () => {
      // However short the run, finishing always shows its final state.
      show(duration, false);
      useReplay.setState({ playing: false, position: duration });
    },
  });
  timeline.to({}, { duration: Math.max(duration, 0.001) });
  timeline.time(timeline.duration(), true);
}

export function playReplay() {
  if (!timeline) return;
  const { position, duration, speed } = useReplay.getState();
  // Playing from the end starts again from the beginning.
  if (position >= duration) seekReplay(0);
  useReplay.setState({ playing: true });
  timeline.timeScale(speed).play();
}

export function pauseReplay() {
  timeline?.pause();
  useReplay.setState({ playing: false });
}

export function seekReplay(seconds: number) {
  if (!timeline) return;
  const { duration } = useReplay.getState();
  const clamped = Math.min(duration, Math.max(0, seconds));
  // Scrubbing shows each moment without sending particles.
  timeline.time(clamped, true);
  show(clamped, false);
  useReplay.setState({ position: clamped });
}

export function setReplaySpeed(speed: Speed) {
  timeline?.timeScale(speed);
  useReplay.setState({ speed });
}

export function stopReplay() {
  timeline?.kill();
  timeline = null;
  applied = 0;
  useReplay.setState({
    runId: null,
    events: [],
    times: [],
    duration: 0,
    playing: false,
    position: 0,
  });
}
