import type { RunEvent } from "@flowforge/shared";
import { create } from "zustand";

export type NodeRunStatus =
  "queued" | "running" | "retrying" | "succeeded" | "cached" | "failed" | "skipped" | "cancelled";

export type RunStatus = "starting" | "running" | "succeeded" | "failed" | "cancelled";

export interface NodeRun {
  status: NodeRunStatus;
  /** Streamed LLM tokens while running, then the node's first output. */
  text: string;
  error?: string;
  /** Output tokens while streaming; input plus output once the node finishes. */
  tokens: number;
  /** Rupees. */
  cost: number;
  durationMs?: number;
}

export interface RunSummary {
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  /** Why the run itself failed, such as its worker stopping, when no node says. */
  error?: string;
}

export interface RunState {
  runId: string | null;
  status: RunStatus | null;
  nodes: Record<string, NodeRun>;
  /** How many values have crossed each edge. */
  edges: Record<string, number>;
  summary: RunSummary | null;
  /** The last event applied, so an event seen twice is ignored. */
  lastSeq: number;
  /** A preview played in the browser, with no model calls. */
  simulated: boolean;
  /** A finished run being replayed on the timeline. */
  replaying: boolean;
}

export const IDLE: RunState = {
  runId: null,
  status: null,
  nodes: {},
  edges: {},
  summary: null,
  lastSeq: 0,
  simulated: false,
  replaying: false,
};

const SKIP_REASONS: Record<string, string> = {
  upstream_failed: "Skipped: an earlier node failed",
  branch_not_taken: "Skipped: this branch was not taken",
  limit_reached: "Skipped: the run reached its spending limit",
  not_rerun: "Not part of this re-run",
};

const FRESH: NodeRun = { status: "queued", text: "", tokens: 0, cost: 0 };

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
  const current = (id && state.nodes[id]) || FRESH;
  const setNode = (patch: Partial<NodeRun>) => {
    if (!id) return next;
    return { ...next, nodes: { ...state.nodes, [id]: { ...current, ...patch } } };
  };
  switch (event.type) {
    case "run_started":
      return { ...next, status: "running" };
    case "node_queued":
      return setNode({ ...FRESH });
    case "node_started":
      return setNode({ status: "running" });
    case "node_retrying":
      // The next attempt streams its reply again from the start.
      return setNode({ status: "retrying", text: "", error: str(p.error) });
    case "node_token":
      return setNode({
        status: "running",
        text: current.text + str(p.text),
        tokens: Math.max(current.tokens, num(p.count)),
      });
    case "node_succeeded": {
      const tokens = num(p.tokensIn) + num(p.tokensOut);
      return setNode({
        status: "succeeded",
        text: firstOutput(p.outputs),
        error: undefined,
        tokens: tokens || current.tokens,
        cost: num(p.cost),
        durationMs: num(p.durationMs),
      });
    }
    case "node_cached":
      return setNode({
        status: "cached",
        error: undefined,
        text:
          str(p.source) === "previous_run"
            ? "Reused from the earlier run"
            : "Reused a cached result",
      });
    case "node_failed":
      return setNode({ status: "failed", error: str(p.error) });
    case "node_skipped":
      return setNode({ status: "skipped", error: SKIP_REASONS[str(p.reason)] ?? "Skipped" });
    case "node_cancelled":
      return setNode({ status: "cancelled" });
    case "edge_data": {
      const edge = event.edgeId;
      if (!edge) return next;
      return { ...next, edges: { ...state.edges, [edge]: (state.edges[edge] ?? 0) + 1 } };
    }
    case "run_finished": {
      const status = str(p.status);
      return {
        ...next,
        status: status === "succeeded" || status === "cancelled" ? status : "failed",
        summary: {
          durationMs: num(p.durationMs),
          tokensIn: num(p.tokensIn),
          tokensOut: num(p.tokensOut),
          cost: num(p.cost),
          ...(str(p.error) && { error: str(p.error) }),
        },
      };
    }
    default:
      return next;
  }
}

export const isRunning = (s: RunState) =>
  !s.replaying && (s.status === "starting" || s.status === "running");

const TERMINAL = new Set<NodeRunStatus>(["succeeded", "cached", "failed", "skipped", "cancelled"]);

export const finishedNodes = (s: RunState) =>
  Object.values(s.nodes).filter((n) => TERMINAL.has(n.status)).length;

export const totalTokens = (s: RunState) =>
  Object.values(s.nodes).reduce((sum, n) => sum + n.tokens, 0);

export const totalCost = (s: RunState) =>
  Object.values(s.nodes).reduce((sum, n) => sum + n.cost, 0);

export type EdgeRunState = "flowed" | "dead" | null;

/** How an edge looks during a run: data crossed it, its branch is dead, or neither yet. */
export function edgeRunState(
  s: RunState,
  id: string,
  source: string,
  target: string,
): EdgeRunState {
  if (s.edges[id]) return "flowed";
  const from = s.nodes[source]?.status;
  const to = s.nodes[target]?.status;
  if (to === "skipped" || to === "cancelled") return "dead";
  if (from === "failed" || from === "skipped" || from === "cancelled") return "dead";
  return null;
}

export const useRun = create<RunState>(() => IDLE);
