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
  return `Run failed: ${failed === 1 ? "1 node" : `${failed} nodes`} failed. See the red nodes.`;
}

/**
 * Starts a run of the saved flow and follows its events. EventSource reconnects by itself after a
 * dropped connection and sends Last-Event-ID, so the API replays only what was missed.
 */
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
  const events = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
  source = events;
  events.onmessage = (message: MessageEvent<string>) => {
    const event = JSON.parse(message.data) as RunEvent;
    useRun.setState((s) => applyEvent(s, event));
    if (event.type !== "run_finished") return;
    stopListening();
    const state = useRun.getState();
    notify(describe(state), state.status === "failed" ? "error" : "info");
  };
  events.onerror = () => {
    // CLOSED means the browser gave up, for example because the API restarted and forgot the run.
    if (events.readyState !== EventSource.CLOSED || source !== events) return;
    stopListening();
    useRun.setState({ status: "failed" });
    notify("Lost the connection to this run", "error");
  };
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
