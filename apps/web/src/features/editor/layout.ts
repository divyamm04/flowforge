/**
 * Auto-layout with ELK's layered algorithm. Frames and Loops become compound nodes, so their
 * contents are laid out inside them and the boxes grow to fit.
 */
import { getNodeType, inputPorts } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import type { ElkNode, ElkPort } from "elkjs/lib/elk-api";
import type { LayoutTarget } from "@/stores/editor";
import { isFrame, type EditorNode } from "@/stores/document";
import { isContainer, sizeOf } from "./graph";

const ROOT_OPTIONS = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.layered.spacing.nodeNodeBetweenLayers": "90",
  "elk.spacing.nodeNode": "40",
  "elk.spacing.componentComponent": "80",
};
const FRAME_PADDING = "[top=76,left=32,bottom=32,right=32]";
// Room for the Loop header and the item/result gutters on either side.
const CONTAINER_PADDING = "[top=150,left=150,bottom=40,right=150]";

const portId = (node: string, side: "in" | "out", name: string | null | undefined) =>
  `${node}::${side}::${name ?? ""}`;

function portsOf(node: EditorNode): ElkPort[] {
  if (node.type !== "flow") return [];
  const type = getNodeType(node.data.nodeType);
  if (!type) return [];
  const port = (side: "in" | "out", name: string, east: boolean): ElkPort => ({
    id: portId(node.id, side, name),
    width: 1,
    height: 1,
    layoutOptions: { "elk.port.side": east ? "EAST" : "WEST" },
  });
  // Inner ports sit on the opposite edge: items leave from the left, results arrive on the right.
  return [
    ...inputPorts(type, node.data.config).map((p) => port("in", p.name, p.inner)),
    ...type.outputs.map((p) => port("out", p.name, !p.inner)),
  ];
}

export function toElkGraph(nodes: EditorNode[], edges: Edge[]): ElkNode {
  const root: ElkNode = { id: "root", layoutOptions: ROOT_OPTIONS, children: [], edges: [] };
  const elkNodes = new Map<string, ElkNode>();
  const ports = new Set<string>();
  const hasChildren = new Set(nodes.flatMap((n) => (n.parentId ? [n.parentId] : [])));
  for (const node of nodes) {
    const compound = hasChildren.has(node.id) && (isFrame(node) || isContainer(node));
    const elk: ElkNode = {
      id: node.id,
      ports: portsOf(node),
      layoutOptions: {
        "elk.portConstraints": "FIXED_SIDE",
        ...(compound ? { "elk.padding": isFrame(node) ? FRAME_PADDING : CONTAINER_PADDING } : {}),
      },
    };
    if (compound) elk.children = [];
    else Object.assign(elk, sizeOf(node));
    for (const p of elk.ports ?? []) ports.add(p.id);
    elkNodes.set(node.id, elk);
    const parent = node.parentId ? elkNodes.get(node.parentId) : undefined;
    (parent?.children ?? root.children!).push(elk);
  }
  root.edges = edges.flatMap((e) => {
    const source = portId(e.source, "out", e.sourceHandle);
    const target = portId(e.target, "in", e.targetHandle);
    return ports.has(source) && ports.has(target)
      ? [{ id: e.id, sources: [source], targets: [target] }]
      : [];
  });
  return root;
}

export function fromElkGraph(root: ElkNode): Map<string, LayoutTarget> {
  const targets = new Map<string, LayoutTarget>();
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      const compound = child.children !== undefined;
      targets.set(child.id, {
        position: { x: child.x ?? 0, y: child.y ?? 0 },
        ...(compound && child.width !== undefined ? { width: child.width } : {}),
        ...(compound && child.height !== undefined ? { height: child.height } : {}),
      });
      visit(child);
    }
  };
  visit(root);
  return targets;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Positions and sizes `t` of the way (0 to 1) from where nodes are to where layout puts them. */
export function interpolate(
  start: Map<string, LayoutTarget>,
  end: Map<string, LayoutTarget>,
  t: number,
): Map<string, LayoutTarget> {
  const result = new Map<string, LayoutTarget>();
  for (const [id, to] of end) {
    const from = start.get(id);
    if (!from) continue;
    const frame: LayoutTarget = {
      position: {
        x: lerp(from.position.x, to.position.x, t),
        y: lerp(from.position.y, to.position.y, t),
      },
    };
    if (to.width !== undefined) frame.width = lerp(from.width ?? to.width, to.width, t);
    if (to.height !== undefined) frame.height = lerp(from.height ?? to.height, to.height, t);
    result.set(id, frame);
  }
  return result;
}
