import type { Flow, FlowUpdate } from "@flowforge/shared";
import type { Edge, Node, Viewport } from "@xyflow/react";

export type EditorNode = Node<{ nodeType: string; config: Record<string, unknown> }, "flow">;

export interface EditorDocument {
  name: string;
  description: string;
  version: number;
  nodes: EditorNode[];
  edges: Edge[];
}

export function fromFlow(flow: Flow): EditorDocument {
  return {
    name: flow.name,
    description: flow.description,
    version: flow.version,
    nodes: flow.nodes.map((n) => ({
      id: n.id,
      type: "flow",
      position: n.position,
      data: { nodeType: n.type, config: n.config },
    })),
    edges: flow.edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourcePort,
      target: e.target,
      targetHandle: e.targetPort,
    })),
  };
}

export function toUpdate(doc: EditorDocument, viewport: Viewport): FlowUpdate {
  return {
    name: doc.name,
    description: doc.description,
    expectedVersion: doc.version,
    viewport,
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      type: n.data.nodeType,
      position: n.position,
      config: n.data.config,
    })),
    edges: doc.edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourcePort: e.sourceHandle ?? "",
      target: e.target,
      targetPort: e.targetHandle ?? "",
    })),
  };
}
