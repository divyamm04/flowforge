/**
 * A browser-only preview of a run: plausible events, timed like a real run, with no model calls.
 * It drives the same store and particle engine as a real run, so it doubles as the stress test
 * for the run animations.
 */
import { getNodeType, type DataType, type RunEvent } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import { isFlowNode, type EditorNode } from "@/stores/document";

type Rand = () => number;

const SAMPLE =
  "The scheduler starts each node as soon as its inputs arrive, so independent branches run at " +
  "the same time and the whole run takes as long as its slowest path.";

const BYTES: Partial<Record<DataType, [number, number]>> = {
  text: [80, 2_000],
  json: [200, 3_000],
  "document[]": [4_000, 20_000],
  "embedding[]": [20_000, 60_000],
};

const between = (rand: Rand, [lo, hi]: [number, number]) => lo + (hi - lo) * rand();

/** A plausible prompt size for a simulated model call. */
const PROMPT_TOKENS = 60;

function isModelNode(nodeType: string): boolean {
  return ["llm", "classifier", "extractor"].includes(nodeType);
}

/** Events for one simulated run of the given flow, with `ts` in seconds from the start. */
export function simulateEvents(
  nodes: EditorNode[],
  edges: Edge[],
  rand: Rand = Math.random,
): RunEvent[] {
  const flowNodes = nodes.filter(isFlowNode);
  const ids = new Set(flowNodes.map((n) => n.id));
  const live = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const incoming = new Map<string, Edge[]>();
  const outgoing = new Map<string, Edge[]>();
  for (const e of live) {
    incoming.set(e.target, [...(incoming.get(e.target) ?? []), e]);
    outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e]);
  }

  // Kahn's order. Edges that would close a cycle (a Loop's result port) are ignored, so a Loop's
  // contents simply run after it in the preview.
  const indegree = new Map(flowNodes.map((n) => [n.id, 0]));
  for (const e of live) indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
  const order: string[] = [];
  const queue = flowNodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id);
  const seen = new Set<string>();
  while (order.length < flowNodes.length) {
    const id = queue.shift() ?? flowNodes.find((n) => !seen.has(n.id))!.id;
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const e of outgoing.get(id) ?? []) {
      const d = (indegree.get(e.target) ?? 1) - 1;
      indegree.set(e.target, d);
      if (d === 0) queue.push(e.target);
    }
  }

  const raw: Omit<RunEvent, "seq" | "runId">[] = [];
  const at = (ts: number, type: RunEvent["type"], extra: Partial<RunEvent> = {}) =>
    raw.push({ ts, type, nodeId: null, edgeId: null, payload: {}, ...extra });
  const end = new Map<string, number>();
  let tokensIn = 0;
  let tokensOut = 0;
  at(0, "run_started", { payload: { nodeCount: flowNodes.length } });

  for (const id of order) {
    const node = flowNodes.find((n) => n.id === id)!;
    const type = getNodeType(node.data.nodeType);
    const ready = Math.max(0.05, ...(incoming.get(id) ?? []).map((e) => end.get(e.source) ?? 0));
    const start = ready + 0.04;
    const model = isModelNode(node.data.nodeType);
    const duration = model ? between(rand, [1.2, 2.6]) : between(rand, [0.25, 0.7]);
    const finish = start + duration;
    end.set(id, finish);
    at(ready, "node_queued", { nodeId: id });
    at(start, "node_started", { nodeId: id });
    let text = type?.label ?? "Done";
    if (model) {
      const words = SAMPLE.split(" ");
      const step = (duration - 0.1) / words.length;
      words.forEach((word, i) =>
        at(start + 0.1 + i * step, "node_token", {
          nodeId: id,
          payload: { text: i ? ` ${word}` : word, count: i + 1 },
        }),
      );
      text = SAMPLE;
      tokensIn += PROMPT_TOKENS;
      tokensOut += words.length;
    }
    at(finish, "node_succeeded", {
      nodeId: id,
      payload: {
        outputs: { value: text },
        durationMs: Math.round(duration * 1000),
        tokensIn: model ? PROMPT_TOKENS : 0,
        tokensOut: model ? SAMPLE.split(" ").length : 0,
        cost: 0,
      },
    });
    for (const e of outgoing.get(id) ?? []) {
      const port = type?.outputs.find((p) => p.name === e.sourceHandle);
      const bytes = Math.round(between(rand, BYTES[port?.dataType ?? "text"] ?? [100, 1_000]));
      at(finish + 0.01, "edge_data", { edgeId: e.id, payload: { size: bytes, preview: "" } });
    }
  }
  const total = Math.max(0, ...end.values()) + 0.1;
  at(total, "run_finished", {
    payload: {
      status: "succeeded",
      durationMs: Math.round(total * 1000),
      tokensIn,
      tokensOut,
      cost: 0,
    },
  });
  return raw.sort((a, b) => a.ts - b.ts).map((e, i) => ({ ...e, runId: "simulated", seq: i + 1 }));
}

/**
 * Plays events at their recorded pace. Each animation frame hands over every event that has
 * come due as one batch. Returns a function that stops playback.
 */
export function playEvents(events: RunEvent[], onEvents: (batch: RunEvent[]) => void): () => void {
  const first = events[0]?.ts ?? 0;
  const startedAt = performance.now();
  let index = 0;
  let frame = 0;
  const step = () => {
    const elapsed = (performance.now() - startedAt) / 1000;
    const due: RunEvent[] = [];
    while (index < events.length && events[index]!.ts - first <= elapsed)
      due.push(events[index++]!);
    if (due.length) onEvents(due);
    frame = index < events.length ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
