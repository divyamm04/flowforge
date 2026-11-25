import { catalog, getNodeType, inputPorts } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { ICONS } from "@/features/nodes/icons";
import type { EditorNode } from "@/stores/document";
import { checkConnection } from "./connections";

const node = (id: string, nodeType: string, config: Record<string, unknown> = {}): EditorNode => ({
  id,
  type: "flow",
  position: { x: 0, y: 0 },
  data: { nodeType, config: { ...getNodeType(nodeType)!.defaultConfig, ...config } },
});

const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge => ({
  id: `${source}-${target}`,
  source,
  sourceHandle,
  target,
  targetHandle,
});

const nodes = [
  node("text", "text_input"),
  node("text2", "text_input"),
  node("split", "text_splitter"),
  node("embed", "embeddings"),
  node("merge", "merge"),
  node("llm", "llm", { prompt: "{{context}} {{question}}" }),
  node("llm2", "llm"),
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

describe("catalog", () => {
  it("has an icon for every node type", () => {
    expect(catalog.nodeTypes.filter((n) => !ICONS[n.icon])).toEqual([]);
  });
  it("lists each template variable once, in order", () => {
    const ports = inputPorts(getNodeType("llm")!, { prompt: "{{ b }} {{a}} {{b}}" });
    expect(ports.map((p) => p.name)).toEqual(["b", "a"]);
  });
});
