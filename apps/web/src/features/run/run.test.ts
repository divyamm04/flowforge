import { describe, expect, it } from "vitest";
import { checkConnection } from "@/features/editor/connections";
import { fromFlow } from "@/stores/document";
import { applyEvent, IDLE, totalTokens } from "@/stores/run";
import { edge, flowFixture, node } from "@/test/fixtures";
import { particleCount, particleRadius } from "./particles";
import { simulateEvents } from "./simulate";
import { stressTestFlow } from "./stress";

const fixed = () => 0.5;

describe("simulateEvents", () => {
  const nodes = [
    node("in", "text_input"),
    node("split", "text_splitter"),
    node("llm", "llm"),
    node("out", "text_output"),
  ];
  const edges = [
    edge("in", "text", "split", "text"),
    edge("in", "text", "llm", "input"),
    edge("llm", "text", "out", "text"),
  ];
  const events = simulateEvents(nodes, edges, fixed);
  const time = (type: string, id: string) =>
    events.find((e) => e.type === type && e.nodeId === id)!.ts;

  it("numbers events in time order and finishes the run", () => {
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.every((e, i) => i === 0 || e.ts >= events[i - 1]!.ts)).toBe(true);
    expect(events.at(-1)?.type).toBe("run_finished");
  });

  it("starts a node only after its inputs finished, and runs branches side by side", () => {
    expect(time("node_started", "llm")).toBeGreaterThan(time("node_succeeded", "in"));
    expect(time("node_started", "out")).toBeGreaterThan(time("node_succeeded", "llm"));
    // split and llm both wait only for "in", so they start together.
    expect(time("node_started", "split")).toBe(time("node_started", "llm"));
  });

  it("streams tokens for model nodes and sends data along every edge", () => {
    expect(
      events.filter((e) => e.type === "node_token" && e.nodeId === "llm").length,
    ).toBeGreaterThan(5);
    expect(events.filter((e) => e.type === "edge_data")).toHaveLength(edges.length);
    const final = events.reduce(applyEvent, IDLE);
    expect(final.status).toBe("succeeded");
    // The run's summary agrees with the sum over its nodes.
    expect(final.summary!.tokensIn + final.summary!.tokensOut).toBe(totalTokens(final));
    expect(Object.values(final.nodes).every((n) => n.status === "succeeded")).toBe(true);
  });

  it("survives a cycle through a Loop's result port", () => {
    const loopNodes = [node("loop", "loop"), node("child", "template", { parentId: "loop" })];
    const loopEdges = [
      edge("loop", "item", "child", "value"),
      edge("child", "text", "loop", "result"),
    ];
    expect(simulateEvents(loopNodes, loopEdges, fixed).at(-1)?.type).toBe("run_finished");
  });
});

describe("stress test flow", () => {
  it("has 100 nodes whose connections are all valid", () => {
    const doc = stressTestFlow({ provider: "groq", model: "m" });
    expect(doc.nodes).toHaveLength(100);
    expect(doc.edges.length).toBeGreaterThan(150);
    const { nodes, edges } = fromFlow({
      ...flowFixture(),
      nodes: doc.nodes,
      edges: doc.edges,
      frames: [],
    });
    const rejected = edges.filter((e, i) => !checkConnection(e, nodes, edges.slice(0, i)).ok);
    expect(rejected).toEqual([]);
  });
});

describe("particles", () => {
  it("scale with the size of the data", () => {
    expect(particleCount(5)).toBe(1);
    expect(particleCount(500)).toBe(3);
    expect(particleCount(1e7)).toBe(4);
    expect(particleRadius(10_000)).toBeGreaterThan(particleRadius(10));
  });
});
