/**
 * Pure helpers for nested graphs. Two kinds of parent exist:
 * - frames, which are visual groups and do not affect connections
 * - container nodes (Loop), whose children form a sub-graph that runs once per item
 *
 * Invariant: in the nodes array every parent comes before its children, as React Flow requires.
 */
import { getNodeType } from "@flowforge/shared";
import type { Edge, XYPosition } from "@xyflow/react";
import { isFrame, type EditorNode, type FlowCanvasNode, type FrameNode } from "@/stores/document";

export const DEFAULT_SIZE = { width: 240, height: 110 };
export const CONTAINER_SIZE = { width: 520, height: 300 };
const GROUP_PADDING = 32;
const GROUP_HEADER = 44;
// Where children may sit inside a parent: below the header, clear of a Loop's port gutters.
const FRAME_INSET = { top: 56, left: 24, right: 24, bottom: 24 };
const CONTAINER_INSET = { top: 120, left: 150, right: 150, bottom: 24 };

export type NodeIndex = Map<string, EditorNode>;

export const indexNodes = (nodes: EditorNode[]): NodeIndex => new Map(nodes.map((n) => [n.id, n]));

export function isContainer(node: EditorNode | undefined): node is FlowCanvasNode {
  return node?.type === "flow" && getNodeType(node.data.nodeType)?.container === true;
}

export function sizeOf(node: EditorNode) {
  return {
    width: node.width ?? node.measured?.width ?? DEFAULT_SIZE.width,
    height: node.height ?? node.measured?.height ?? DEFAULT_SIZE.height,
  };
}

export function absolutePosition(node: EditorNode, index: NodeIndex): XYPosition {
  let { x, y } = node.position;
  let parent = node.parentId ? index.get(node.parentId) : undefined;
  while (parent) {
    x += parent.position.x;
    y += parent.position.y;
    parent = parent.parentId ? index.get(parent.parentId) : undefined;
  }
  return { x, y };
}

/** The container a node's regular ports belong to, or null at the top level. Frames are transparent. */
export function scopeOf(node: EditorNode, index: NodeIndex): string | null {
  const parent = node.parentId ? index.get(node.parentId) : undefined;
  return isContainer(parent) ? parent.id : null;
}

/** The given ids plus everything nested inside them. */
export function withDescendants(ids: Iterable<string>, nodes: EditorNode[]): Set<string> {
  const result = new Set(ids);
  for (const n of nodes) if (n.parentId && result.has(n.parentId)) result.add(n.id);
  return result;
}

export function canNest(child: EditorNode, parent: EditorNode): boolean {
  if (isFrame(child)) return false;
  if (isFrame(parent)) return true;
  return isContainer(parent) && !isContainer(child);
}

/** The innermost frame or container under the centre of `node`, or null for the top level. */
export function findDropTarget(node: EditorNode, nodes: EditorNode[]): string | null {
  const index = indexNodes(nodes);
  const own = withDescendants([node.id], nodes);
  const { width, height } = sizeOf(node);
  const origin = absolutePosition(node, index);
  const cx = origin.x + width / 2;
  const cy = origin.y + height / 2;
  let best: { id: string; area: number } | null = null;
  for (const candidate of nodes) {
    if (own.has(candidate.id) || !canNest(node, candidate)) continue;
    const p = absolutePosition(candidate, index);
    const size = sizeOf(candidate);
    const inside = cx >= p.x && cx <= p.x + size.width && cy >= p.y && cy <= p.y + size.height;
    const area = size.width * size.height;
    if (inside && (!best || area < best.area)) best = { id: candidate.id, area };
  }
  return best?.id ?? null;
}

function detach(node: EditorNode): EditorNode {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { parentId, ...rest } = node;
  return rest as EditorNode;
}

/** Moves a node into `parentId` (or to the top level) without changing where it appears. */
export function reparent(nodes: EditorNode[], id: string, parentId: string | null): EditorNode[] {
  const index = indexNodes(nodes);
  const node = index.get(id);
  const parent = parentId ? index.get(parentId) : undefined;
  if (!node || (parentId && !parent)) return nodes;
  const absolute = absolutePosition(node, index);
  const base = parent ? absolutePosition(parent, index) : { x: 0, y: 0 };
  const position = { x: absolute.x - base.x, y: absolute.y - base.y };
  const moved = parentId
    ? ({ ...node, parentId, position } as EditorNode)
    : ({ ...detach(node), position } as EditorNode);
  // Move the subtree to the end so it stays after its new parent.
  const subtree = withDescendants([id], nodes);
  return [
    ...nodes.filter((n) => !subtree.has(n.id)),
    ...nodes.filter((n) => subtree.has(n.id)).map((n) => (n.id === id ? moved : n)),
  ];
}

/** Keeps a child inside its parent's content area, growing the parent if needed. */
export function fitToParent(nodes: EditorNode[], id: string): EditorNode[] {
  const index = indexNodes(nodes);
  const child = index.get(id);
  const parent = child?.parentId ? index.get(child.parentId) : undefined;
  if (!child || !parent) return nodes;
  const inset = isFrame(parent) ? FRAME_INSET : CONTAINER_INSET;
  const size = sizeOf(child);
  const own = sizeOf(parent);
  const x = Math.max(child.position.x, inset.left);
  const y = Math.max(child.position.y, inset.top);
  const width = Math.max(own.width, x + size.width + inset.right);
  const height = Math.max(own.height, y + size.height + inset.bottom);
  if (
    x === child.position.x &&
    y === child.position.y &&
    width === own.width &&
    height === own.height
  )
    return nodes;
  return nodes.map((n) =>
    n.id === id
      ? ({ ...n, position: { x, y } } as EditorNode)
      : n.id === parent.id
        ? ({ ...n, width, height } as EditorNode)
        : n,
  );
}

export function groupSelection(nodes: EditorNode[]): EditorNode[] | null {
  const picked = nodes.filter((n) => n.selected && !n.parentId && !isFrame(n));
  if (picked.length === 0) return null;
  const boxes = picked.map((n) => ({ ...n.position, ...sizeOf(n) }));
  const minX = Math.min(...boxes.map((b) => b.x)) - GROUP_PADDING;
  const minY = Math.min(...boxes.map((b) => b.y)) - GROUP_PADDING - GROUP_HEADER;
  const maxX = Math.max(...boxes.map((b) => b.x + b.width)) + GROUP_PADDING;
  const maxY = Math.max(...boxes.map((b) => b.y + b.height)) + GROUP_PADDING;
  const frame: FrameNode = {
    id: crypto.randomUUID(),
    type: "frame",
    position: { x: minX, y: minY },
    width: maxX - minX,
    height: maxY - minY,
    selected: true,
    data: { label: "Group" },
  };
  const ids = new Set(picked.map((n) => n.id));
  return [
    frame,
    ...nodes.map((n) =>
      ids.has(n.id)
        ? ({
            ...n,
            parentId: frame.id,
            selected: false,
            position: { x: n.position.x - minX, y: n.position.y - minY },
          } as EditorNode)
        : { ...n, selected: false },
    ),
  ];
}

/** Removes frames, keeping their contents where they are. */
export function ungroup(nodes: EditorNode[], frameIds: Set<string>): EditorNode[] {
  let next = nodes;
  for (const child of nodes) {
    if (child.parentId && frameIds.has(child.parentId)) next = reparent(next, child.id, null);
  }
  return next.filter((n) => !frameIds.has(n.id));
}

/** Deletes the selection. Deleting a frame keeps its contents; deleting a Loop deletes them. */
export function deleteSelection(nodes: EditorNode[], edges: Edge[]) {
  const selected = nodes.filter((n) => n.selected);
  const frames = new Set(selected.filter(isFrame).map((n) => n.id));
  const kept = ungroup(nodes, frames);
  const doomed = withDescendants(
    selected.filter((n) => !isFrame(n)).map((n) => n.id),
    kept,
  );
  return {
    nodes: kept.filter((n) => !doomed.has(n.id)),
    edges: edges.filter((e) => !e.selected && !doomed.has(e.source) && !doomed.has(e.target)),
  };
}

export interface Clip {
  nodes: EditorNode[];
  edges: Edge[];
  /** Absolute positions, used when a node's parent is not in the clip or the target flow. */
  absolute: Record<string, XYPosition>;
}

export const CLIP_MARKER = "flowforge/clip@1";

export function copySelection(nodes: EditorNode[], edges: Edge[]): Clip | null {
  const selected = nodes.filter((n) => n.selected).map((n) => n.id);
  if (selected.length === 0) return null;
  const ids = withDescendants(selected, nodes);
  const index = indexNodes(nodes);
  const picked = nodes
    .filter((n) => ids.has(n.id))
    .map((n) => {
      const clean = { ...n, selected: false, dragging: false } as EditorNode;
      delete clean.measured;
      return clean;
    });
  return {
    nodes: picked,
    absolute: Object.fromEntries(picked.map((n) => [n.id, absolutePosition(n, index)])),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ ...e, selected: false })),
  };
}

/**
 * Gives a clip fresh ids so it can be pasted any number of times. A node whose parent was not
 * copied stays in that parent if it exists in `existing`, otherwise it lands at the top level.
 */
export function instantiate(clip: Clip, offset: number, existing: EditorNode[] = []): Clip {
  const ids = new Map(clip.nodes.map((n) => [n.id, crypto.randomUUID()]));
  const present = new Set(existing.map((n) => n.id));
  const fresh = (id: string) => ids.get(id) ?? id;
  const shift = (p: XYPosition) => ({ x: p.x + offset, y: p.y + offset });
  return {
    absolute: {},
    nodes: clip.nodes.map((n) => {
      if (n.parentId && ids.has(n.parentId))
        return { ...n, id: fresh(n.id), parentId: fresh(n.parentId) } as EditorNode;
      const root = { ...n, id: fresh(n.id), selected: true } as EditorNode;
      if (n.parentId && present.has(n.parentId))
        return { ...root, position: shift(n.position) } as EditorNode;
      return { ...detach(root), position: shift(clip.absolute[n.id] ?? n.position) } as EditorNode;
    }),
    edges: clip.edges.map((e) => ({
      ...e,
      id: crypto.randomUUID(),
      source: fresh(e.source),
      target: fresh(e.target),
    })),
  };
}

export function parseClip(text: string): Clip | null {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { marker, nodes, edges, absolute } = value as Record<string, unknown>;
    if (marker !== CLIP_MARKER || !Array.isArray(nodes) || !Array.isArray(edges)) return null;
    if (typeof absolute !== "object" || absolute === null) return null;
    const known = nodes.every(
      (n: EditorNode) =>
        typeof n?.id === "string" &&
        (n.type === "frame" || (n.type === "flow" && getNodeType(n.data?.nodeType) !== undefined)),
    );
    return known
      ? {
          nodes: nodes as EditorNode[],
          edges: edges as Edge[],
          absolute: absolute as Clip["absolute"],
        }
      : null;
  } catch {
    return null;
  }
}
