import type { RunEvent } from "@flowforge/shared";
import { notify } from "@/components/toasts";
import { clearParticles, emitParticles } from "@/features/run/particles";
import { loadReplay, stopReplay } from "@/features/run/replay";
import { playEvents, simulateEvents } from "@/features/run/simulate";
import { ApiError, api } from "@/lib/api";
import { useEditor } from "@/stores/editor";
import { applyEvent, IDLE, isRunning, useRun, type RunState } from "@/stores/run";

let source: EventSource | null = null;
let stopPlayback: (() => void) | null = null;

function stopListening() {
  stopReplay();
  source?.close();
  source = null;
  stopPlayback?.();
  stopPlayback = null;
}

function describe(state: RunState): string {
  const seconds = ((state.summary?.durationMs ?? 0) / 1000).toFixed(1);
  const tokens = (state.summary?.tokensIn ?? 0) + (state.summary?.tokensOut ?? 0);
  const usage = tokens ? `, ${tokens} tokens` : "";
  const preview = state.simulated ? "Preview finished" : "Run finished";
  if (state.status === "succeeded") return `${preview} in ${seconds}s${usage}`;
  if (state.status === "cancelled") return state.simulated ? "Preview stopped" : "Run stopped";
  const failed = Object.values(state.nodes).filter((n) => n.status === "failed").length;
  // A run-level reason, such as a spending limit or a stopped worker, says more than a count.
  if (state.summary?.error) return `Run failed: ${state.summary.error}`;
  return `Run failed: ${failed === 1 ? "1 node" : `${failed} nodes`} failed. See the red nodes.`;
}

interface ReceiveOptions {
  animate: boolean;
  announce: boolean;
}

/**
 * Applies events to the canvas, all events of one batch in a single store update. Live events
 * also animate: data crossing an edge sends particles along it. Replays of finished runs arrive
 * all at once, so they skip the particles.
 */
function receive(events: RunEvent[], { animate, announce }: ReceiveOptions) {
  if (events.length === 0) return;
  useRun.setState((s) => events.reduce(applyEvent, s));
  if (animate)
    for (const e of events)
      if (e.type === "edge_data" && e.edgeId)
        emitParticles(e.edgeId, typeof e.payload.size === "number" ? e.payload.size : 0);
  if (!events.some((e) => e.type === "run_finished")) return;
  stopListening();
  const state = useRun.getState();
  if (announce) notify(describe(state), state.status === "failed" ? "error" : "info");
}

/**
 * Collects events and applies them once per animation frame. A busy run sends hundreds of events
 * a second; one store update per frame instead of per event keeps frames short.
 */
function batched(options: ReceiveOptions) {
  let queue: RunEvent[] = [];
  let frame = 0;
  const flush = () => {
    frame = 0;
    const events = queue;
    queue = [];
    receive(events, options);
  };
  return (event: RunEvent) => {
    queue.push(event);
    if (!frame) frame = requestAnimationFrame(flush);
  };
}

/** How long a new run may wait in the queue before the editor says no worker took it. */
export const WORKER_HINT_MS = 4000;

/**
 * Follows a run's events onto the canvas. EventSource reconnects by itself after a dropped
 * connection and sends Last-Event-ID, so the API replays only what was missed.
 */
function watchRun(runId: string, { live }: { live: boolean }) {
  const events = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
  source = events;
  // A finished run's stored events arrive in one burst; animating them would fire every
  // particle at once. Animate only events that arrive while the run is happening.
  const enqueue = batched({ animate: live, announce: live });
  events.onmessage = (message: MessageEvent<string>) =>
    enqueue(JSON.parse(message.data) as RunEvent);
  events.onerror = () => {
    // CLOSED means the browser gave up, for example because the run was deleted with its flow.
    if (events.readyState !== EventSource.CLOSED || source !== events) return;
    stopListening();
    useRun.setState({ status: "failed" });
    notify("Lost the connection to this run", "error");
  };
}

/** Queues a run of the saved flow for the worker and follows it. */
export async function startRun(flowId: string): Promise<void> {
  if (isRunning(useRun.getState())) return;
  stopListening();
  clearParticles();
  useRun.setState({ ...IDLE, status: "starting" });
  let runId: string;
  try {
    ({ runId } = await api.startRun(flowId));
  } catch (error) {
    useRun.setState(IDLE);
    const message = error instanceof ApiError ? error.message : "Could not reach the API";
    notify(message, "error");
    return;
  }
  useRun.setState({ runId });
  watchRun(runId, { live: true });
  setTimeout(() => {
    const state = useRun.getState();
    if (state.runId === runId && state.lastSeq === 0)
      notify("Waiting for a worker to take this run. pnpm dev starts one.", "info");
  }, WORKER_HINT_MS);
}

/**
 * Opens a past run on the replay timeline: the canvas shows each node's result as the run left
 * it, and Play walks through the run again at its recorded pace.
 */
export async function replayRun(runId: string) {
  if (isRunning(useRun.getState())) return;
  stopListening();
  clearParticles();
  try {
    loadReplay(runId, await api.eventLog(runId));
  } catch (error) {
    notify(error instanceof ApiError ? error.message : "Could not load that run", "error");
  }
}

/** Follows a run that was just queued, such as a re-run of one node. */
export function followRun(runId: string) {
  stopListening();
  clearParticles();
  useRun.setState({ ...IDLE, runId, status: "starting" });
  watchRun(runId, { live: true });
}

/**
 * Plays a made-up run of the current flow in the browser, with the real animations and no
 * model calls or cost. Useful to preview a flow and to stress-test the canvas.
 */
export function simulateRun() {
  if (isRunning(useRun.getState())) return;
  stopListening();
  clearParticles();
  const { nodes, edges } = useEditor.getState();
  if (!nodes.some((n) => n.type === "flow")) {
    notify("Add some nodes first");
    return;
  }
  useRun.setState({ ...IDLE, runId: "simulated", status: "starting", simulated: true });
  stopPlayback = playEvents(simulateEvents(nodes, edges), (events) =>
    receive(events, { animate: true, announce: true }),
  );
}

/** Stops the current run, or the current preview. */
export function cancelRun() {
  const state = useRun.getState();
  if (state.simulated) {
    stopListening();
    let seq = state.lastSeq;
    const synthetic = (type: RunEvent["type"], nodeId: string | null, payload = {}): RunEvent => ({
      runId: "simulated",
      seq: ++seq,
      ts: Date.now() / 1000,
      type,
      nodeId,
      edgeId: null,
      payload,
    });
    const unfinished = Object.entries(state.nodes).filter(([, n]) =>
      ["queued", "running", "retrying"].includes(n.status),
    );
    receive(
      [
        ...unfinished.map(([id]) => synthetic("node_cancelled", id)),
        synthetic("run_finished", null, { status: "cancelled" }),
      ],
      { animate: false, announce: true },
    );
    return;
  }
  if (state.runId)
    void api.cancelRun(state.runId).catch(() => notify("Could not stop the run", "error"));
}

/** Forgets the last run, for example when another flow opens. */
export function resetRun() {
  stopListening();
  clearParticles();
  useRun.setState(IDLE);
}
