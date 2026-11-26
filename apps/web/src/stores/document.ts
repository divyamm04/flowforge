import { getNodeType, type Flow, type FlowUpdate, type NodeSettings } from "@flowforge/shared";
import type { Edge, Node, Viewport } from "@xyflow/react";

export type FlowNodeData = {
  nodeType: string;
  config: Record<string, unknown>;
  /** Retries and timeout; absent means the node type's defaults. */
  settings?: NodeSettings | null;
};
export type FrameData = { label: string };
export type FlowCanvasNode = Node<FlowNodeData, "flow">;
export type FrameNode = Node<FrameData, "frame">;
export type EditorNode = FlowCanvasNode | FrameNode;

export const isFrame = (node: EditorNode): node is FrameNode => node.type === "frame";
export const isFlowNode = (node: EditorNode): node is FlowCanvasNode => node.type === "flow";

export interface EditorDocument {
  name: string;
  description: string;
  version: number;
  nodes: EditorNode[];
  edges: Edge[];
}

const FRAME_FALLBACK = { width: 400, height: 300 };

export function fromFlow(flow: Flow): EditorDocument {
  const frames: FrameNode[] = flow.frames.map((f) => ({
    id: f.id,
    type: "frame",
    position: f.position,
    width: f.size.width,
    height: f.size.height,
    data: { label: f.label },
  }));
  const nodes: FlowCanvasNode[] = flow.nodes.map((n) => ({
    id: n.id,
    type: "flow",
    position: n.position,
    data: { nodeType: n.type, config: n.config, ...(n.settings ? { settings: n.settings } : {}) },
    ...(n.parentId ? { parentId: n.parentId } : {}),
    ...(n.size ? { width: n.size.width, height: n.size.height } : {}),
  }));
  // React Flow needs every parent before its children: frames, then containers, then the rest.
  const isContainer = (n: FlowCanvasNode) => getNodeType(n.data.nodeType)?.container === true;
  return {
    name: flow.name,
    description: flow.description,
    version: flow.version,
    nodes: [...frames, ...nodes.filter(isContainer), ...nodes.filter((n) => !isContainer(n))],
    edges: flow.edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourcePort,
      target: e.target,
      targetHandle: e.targetPort,
    })),
  };
}

export function toUpdate(doc: EditorDocument, viewport: Viewport, checkpoint = false): FlowUpdate {
  return {
    name: doc.name,
    description: doc.description,
    expectedVersion: doc.version,
    checkpoint,
    viewport,
    nodes: doc.nodes.filter(isFlowNode).map((n) => ({
      id: n.id,
      type: n.data.nodeType,
      position: n.position,
      config: n.data.config,
      parentId: n.parentId ?? null,
      settings: n.data.settings ?? null,
      size:
        n.width !== undefined && n.height !== undefined
          ? { width: n.width, height: n.height }
          : null,
    })),
    frames: doc.nodes.filter(isFrame).map((f) => ({
      id: f.id,
      label: f.data.label,
      position: f.position,
      size: {
        width: f.width ?? f.measured?.width ?? FRAME_FALLBACK.width,
        height: f.height ?? f.measured?.height ?? FRAME_FALLBACK.height,
      },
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
