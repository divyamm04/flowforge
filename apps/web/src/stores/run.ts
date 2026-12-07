import type { RunEvent } from "@flowforge/shared";
import { create } from "zustand";

export type NodeRunStatus =
  "queued" | "running" | "retrying" | "succeeded" | "failed" | "skipped" | "cancelled";

export type RunStatus = "starting" | "running" | "succeeded" | "failed" | "cancelled";

export interface NodeRun {
  status: NodeRunStatus;
  /** Streamed LLM tokens while running, then the node's first output. */
  text: string;
  error?: string;
}

export interface RunSummary {
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  /** Why the run itself failed, such as its worker stopping, when no node says. */
  error?: string;
}

export interface RunState {
  runId: string | null;
  status: RunStatus | null;
  nodes: Record<string, NodeRun>;
  summary: RunSummary | null;
  /** The last event applied, so an event seen twice is ignored. */
  lastSeq: number;
}

export const IDLE: RunState = { runId: null, status: null, nodes: {}, summary: null, lastSeq: 0 };

const SKIP_REASONS: Record<string, string> = {
  upstream_failed: "Skipped: an earlier node failed",
  branch_not_taken: "Skipped: this branch was not taken",
  limit_reached: "Skipped: the run reached its spending limit",
};

const num = (value: unknown) => (typeof value === "number" ? value : 0);
const str = (value: unknown) => (typeof value === "string" ? value : "");

function firstOutput(outputs: unknown): string {
  if (!outputs || typeof outputs !== "object") return "";
  const [first] = Object.values(outputs as Record<string, unknown>);
  return str(first);
}

/** Applies one event from the API's stream. Pure, so the canvas state is easy to test. */
export function applyEvent(state: RunState, event: RunEvent): RunState {
  if (event.seq <= state.lastSeq) return state;
  const next = { ...state, lastSeq: event.seq };
  const id = event.nodeId;
  const p = event.payload;
  const setNode = (patch: Partial<NodeRun>) => {
    if (!id) return next;
    const current = state.nodes[id] ?? { status: "queued", text: "" };
    return { ...next, nodes: { ...state.nodes, [id]: { ...current, ...patch } } };
  };
  switch (event.type) {
    case "run_started":
      return { ...next, status: "running" };
    case "node_queued":
      return setNode({ status: "queued", text: "", error: undefined });
    case "node_started":
      return setNode({ status: "running" });
    case "node_retrying":
      // The next attempt streams its reply again from the start.
      return setNode({ status: "retrying", text: "", error: str(p.error) });
    case "node_token": {
      const text = (id && state.nodes[id]?.text) || "";
      return setNode({ status: "running", text: text + str(p.text) });
    }
    case "node_succeeded":
      return setNode({ status: "succeeded", text: firstOutput(p.outputs), error: undefined });
    case "node_failed":
      return setNode({ status: "failed", error: str(p.error) });
    case "node_skipped":
      return setNode({ status: "skipped", error: SKIP_REASONS[str(p.reason)] ?? "Skipped" });
    case "node_cancelled":
      return setNode({ status: "cancelled" });
    case "run_finished": {
      const status = str(p.status);
      return {
        ...next,
        status: status === "succeeded" || status === "cancelled" ? status : "failed",
        summary: {
          durationMs: num(p.durationMs),
          tokensIn: num(p.tokensIn),
          tokensOut: num(p.tokensOut),
          ...(str(p.error) && { error: str(p.error) }),
        },
      };
    }
    default:
      return next;
  }
}

export const isRunning = (s: RunState) => s.status === "starting" || s.status === "running";

export const useRun = create<RunState>(() => IDLE);
