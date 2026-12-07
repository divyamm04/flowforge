import type { RunEvent } from "@flowforge/shared";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { applyEvent, IDLE, isRunning, useRun, type RunState } from "@/stores/run";

let source: EventSource | null = null;

function stopListening() {
  source?.close();
  source = null;
}

function describe(state: RunState): string {
  const seconds = ((state.summary?.durationMs ?? 0) / 1000).toFixed(1);
  const tokens = (state.summary?.tokensIn ?? 0) + (state.summary?.tokensOut ?? 0);
  const usage = tokens ? `, ${tokens} tokens` : "";
  if (state.status === "succeeded") return `Run finished in ${seconds}s${usage}`;
  if (state.status === "cancelled") return "Run stopped";
  const failed = Object.values(state.nodes).filter((n) => n.status === "failed").length;
  // A run-level reason, such as a spending limit or a stopped worker, says more than a count.
  if (state.summary?.error) return `Run failed: ${state.summary.error}`;
  return `Run failed: ${failed === 1 ? "1 node" : `${failed} nodes`} failed. See the red nodes.`;
}

/** How long a new run may wait in the queue before the editor says no worker took it. */
export const WORKER_HINT_MS = 4000;

/**
 * Follows a run's events onto the canvas. EventSource reconnects by itself after a dropped
 * connection and sends Last-Event-ID, so the API replays only what was missed. A finished run's
 * events all arrive at once, which replays it.
 */
function watchRun(runId: string, { announce }: { announce: boolean }) {
  const events = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
  source = events;
  events.onmessage = (message: MessageEvent<string>) => {
    const event = JSON.parse(message.data) as RunEvent;
    useRun.setState((s) => applyEvent(s, event));
    if (event.type !== "run_finished") return;
    stopListening();
    const state = useRun.getState();
    if (announce) notify(describe(state), state.status === "failed" ? "error" : "info");
  };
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
  watchRun(runId, { announce: true });
  setTimeout(() => {
    const state = useRun.getState();
    if (state.runId === runId && state.lastSeq === 0)
      notify("Waiting for a worker to take this run. pnpm dev starts one.", "info");
  }, WORKER_HINT_MS);
}

/** Shows a past run on the canvas: each node's result, as the run left it. */
export function replayRun(runId: string) {
  if (isRunning(useRun.getState())) return;
  stopListening();
  useRun.setState({ ...IDLE, runId, status: "starting" });
  watchRun(runId, { announce: false });
}

export function cancelRun() {
  const { runId } = useRun.getState();
  if (runId) void api.cancelRun(runId).catch(() => notify("Could not stop the run", "error"));
}

/** Forgets the last run, for example when another flow opens. */
export function resetRun() {
  stopListening();
  useRun.setState(IDLE);
}
