import { catalog, getNodeType, inputPorts } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { ICONS } from "@/features/nodes/icons";
import { edge, node } from "@/test/fixtures";
import { checkConnection, invalidEdges } from "./connections";

const nodes = [
  node("text", "text_input"),
  node("text2", "text_input"),
  node("split", "text_splitter"),
  node("embed", "embeddings"),
  node("merge", "merge"),
  node("llm", "llm", { config: { prompt: "{{context}} {{question}}" } }),
  node("llm2", "llm"),
  node("loop", "loop", { width: 500, height: 300 }),
  node("inner", "llm", { parentId: "loop" }),
  node("inner2", "text_output", { parentId: "loop" }),
];

const reason = (e: Edge, edges: Edge[] = []) => {
  const result = checkConnection(e, nodes, edges);
  return result.ok ? null : result.reason;
};

describe("checkConnection", () => {
  it("accepts compatible ports", () => {
    expect(reason(edge("text", "text", "split", "text"))).toBeNull();
  });
  it("explains a type mismatch", () => {
    expect(reason(edge("text", "text", "embed", "documents"))).toMatch(/does not accept text/);
  });
  it("accepts ports created by template variables", () => {
    expect(reason(edge("text", "text", "llm", "question"))).toBeNull();
    expect(reason(edge("text", "text", "llm", "missing"))).not.toBeNull();
  });
  it("allows one edge into a single input", () => {
    const taken = [edge("text", "text", "split", "text")];
    expect(reason(edge("text2", "text", "split", "text"), taken)).toMatch(/already has/);
  });
  it("allows many edges into a multiple input, without duplicates", () => {
    const first = edge("text", "text", "merge", "values");
    expect(reason(edge("text2", "text", "merge", "values"), [first])).toBeNull();
    expect(reason(first, [first])).toMatch(/already connected/);
  });
  it("rejects cycles and self connections", () => {
    const forward = edge("llm2", "text", "llm", "context");
    expect(reason(edge("llm", "text", "llm2", "input"), [forward])).toMatch(/cycle/);
    expect(reason(edge("llm", "text", "llm", "context"))).toMatch(/itself/);
  });
});

describe("loop boundaries", () => {
  it("connects a loop's inner ports to its children", () => {
    const itemIn = edge("loop", "item", "inner", "input");
    expect(reason(itemIn)).toBeNull();
    // Per-item edges are not a cycle, even though they leave and re-enter the loop.
    expect(reason(edge("inner", "text", "loop", "result"), [itemIn])).toBeNull();
  });
  it("keeps the outside and the inside apart", () => {
    expect(reason(edge("text", "text", "inner", "input"))).toMatch(/inside a loop/);
    expect(reason(edge("inner", "text", "llm2", "input"))).toMatch(/inside a loop/);
    expect(reason(edge("loop", "item", "llm2", "input"))).toMatch(/inside a loop/);
  });
  it("connects the loop's outer ports to the outside", () => {
    expect(reason(edge("llm2", "text", "loop", "items"))).toBeNull();
    expect(reason(edge("inner", "text", "loop", "items"))).toMatch(/inside a loop/);
  });
  it("finds edges a move has made invalid", () => {
    const edges = [edge("loop", "item", "inner", "input"), edge("text", "text", "split", "text")];
    const moved = nodes.map((n) => (n.id === "inner" ? { ...n, parentId: undefined } : n));
    expect(invalidEdges(moved, edges).map((e) => e.id)).toEqual([edges[0]!.id]);
  });
  it("finds edges whose template port was renamed", () => {
    const edges = [edge("text", "text", "llm", "question")];
    const renamed = nodes.map((n) =>
      n.id === "llm" && n.type === "flow"
        ? { ...n, data: { ...n.data, config: { prompt: "{{q}}" } } }
        : n,
    );
    expect(invalidEdges(renamed, edges)).toHaveLength(1);
  });
});

describe("catalog", () => {
  it("has an icon for every node type", () => {
    expect(catalog.nodeTypes.filter((n) => !ICONS[n.icon])).toEqual([]);
  });
  it("lists each template variable once, in order", () => {
    const ports = inputPorts(getNodeType("llm")!, { prompt: "{{ b }} {{a}} {{b}}" });
    expect(ports.map((p) => p.name)).toEqual(["b", "a"]);
  });
});
