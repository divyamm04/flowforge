import { getNodeType, type Flow } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import type { EditorNode, FlowCanvasNode, FrameNode } from "@/stores/document";

export function node(
  id: string,
  nodeType: string,
  extra: Partial<FlowCanvasNode> & { config?: Record<string, unknown> } = {},
): FlowCanvasNode {
  const { config, ...rest } = extra;
  return {
    id,
    type: "flow",
    position: { x: 0, y: 0 },
    data: { nodeType, config: { ...getNodeType(nodeType)!.defaultConfig, ...config } },
    ...rest,
  };
}

export function frame(id: string, extra: Partial<FrameNode> = {}): FrameNode {
  return {
    id,
    type: "frame",
    position: { x: 0, y: 0 },
    width: 600,
    height: 400,
    data: { label: "Group" },
    ...extra,
  };
}

export const edge = (
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
): Edge => ({
  id: `${source}.${sourceHandle}-${target}.${targetHandle}`,
  source,
  sourceHandle,
  target,
  targetHandle,
});

export const flowFixture = (extra: Partial<Flow> = {}): Flow => ({
  id: "f",
  name: "Demo",
  description: "",
  version: 3,
  limits: { maxTokens: null, maxCost: null },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  viewport: { x: 1, y: 2, zoom: 0.5 },
  example: false,
  canEdit: true,
  frames: [],
  nodes: [
    {
      id: "a",
      type: "text_input",
      position: { x: 0, y: 0 },
      config: { text: "hi" },
      parentId: null,
      size: null,
      settings: null,
    },
    {
      id: "b",
      type: "text_output",
      position: { x: 300, y: 0 },
      config: {},
      parentId: null,
      size: null,
      settings: null,
    },
  ],
  edges: [{ id: "e", source: "a", sourcePort: "text", target: "b", targetPort: "text" }],
  ...extra,
});

export const ids = (nodes: EditorNode[]) => nodes.map((n) => n.id);
