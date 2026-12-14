import { getNodeType, type Flow, type FlowDocument, type NodeSettings } from "@flowforge/shared";
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type XYPosition,
} from "@xyflow/react";
import { create } from "zustand";
import { checkConnection, invalidEdges } from "@/features/editor/connections";
import * as graph from "@/features/editor/graph";
import { fromFlow, type EditorDocument, type EditorNode } from "./document";

const HISTORY_LIMIT = 100;
/** Edits with the same key inside this window (typing, dragging, resizing) undo as one step. */
const COALESCE_MS = 1000;

interface Snapshot {
  name: string;
  nodes: EditorNode[];
  edges: Edge[];
}

export interface LayoutTarget {
  position: XYPosition;
  width?: number;
  height?: number;
}

interface EditorState extends EditorDocument {
  flowId: string;
  /** Bumped on every edit, so a save knows whether edits arrived while it ran. */
  revision: number;
  savedRevision: number;
  past: Snapshot[];
  future: Snapshot[];
  lastEdit: { key: string; at: number } | null;
  /** Config new nodes start with instead of their type's defaults, for the keys they have. */
  newNodeConfig: Record<string, unknown>;

  load: (flow: Flow) => void;
  /** Replaces the canvas with an earlier version, as one undoable edit. */
  restore: (doc: FlowDocument) => void;
  setNewNodeConfig: (config: Record<string, unknown>) => void;
  rename: (name: string) => void;
  /** Returns the new node id. */
  addNode: (type: string, position: XYPosition) => string | undefined;
  /** `also` sets more keys in the same undo step, such as a model that goes with a provider. */
  updateConfig: (id: string, key: string, value: unknown, also?: Record<string, unknown>) => void;
  setFrameLabel: (id: string, label: string) => void;
  /** Changes how the engine runs a node: retries, timeout, caching. */
  updateSettings: (id: string, patch: Partial<NodeSettings>) => void;
  onNodesChange: (changes: NodeChange<EditorNode>[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  connect: (connection: Connection) => boolean;
  /** Re-parents dropped nodes. Returns how many edges became invalid and were removed. */
  dropNodes: (ids: string[]) => number;
  deleteSelection: () => void;
  paste: (clip: graph.Clip) => void;
  group: () => boolean;
  ungroup: () => boolean;
  beginLayout: () => void;
  applyLayout: (targets: Map<string, LayoutTarget>) => void;
  undo: () => void;
  redo: () => void;
  markSaved: (version: number, revision: number) => void;
}

type State = EditorState;

const snapshot = (s: State): Snapshot => ({ name: s.name, nodes: s.nodes, edges: s.edges });

/** History entry for an edit that is about to happen. */
function record(s: State, key?: string): Partial<State> {
  const now = Date.now();
  if (key && s.lastEdit?.key === key && now - s.lastEdit.at < COALESCE_MS)
    return { lastEdit: { key, at: now } };
  return {
    past: [...s.past, snapshot(s)].slice(-HISTORY_LIMIT),
    future: [],
    lastEdit: key ? { key, at: now } : null,
  };
}

function editKey(changes: NodeChange<EditorNode>[]): string | null | undefined {
  const edits = changes.filter(
    (c) =>
      c.type === "add" ||
      c.type === "remove" ||
      c.type === "replace" ||
      (c.type === "position" && c.position !== undefined) ||
      (c.type === "dimensions" && (c.resizing === true || c.setAttributes !== undefined)),
  );
  if (edits.length === 0) return null;
  if (edits.every((c) => c.type === "position")) return "move";
  if (edits.every((c) => c.type === "dimensions")) return "resize";
  return undefined;
}

function withoutInvalidEdges(nodes: EditorNode[], edges: Edge[]) {
  const bad = new Set(invalidEdges(nodes, edges).map((e) => e.id));
  return bad.size ? edges.filter((e) => !bad.has(e.id)) : edges;
}

const unselect = (n: EditorNode) => (n.selected ? { ...n, selected: false } : n);

function newConfig(defaults: Record<string, unknown>, overrides: Record<string, unknown>) {
  const config = structuredClone(defaults);
  for (const [key, value] of Object.entries(overrides)) if (key in config) config[key] = value;
  return config;
}

export const useEditor = create<EditorState>()((set, get) => ({
  flowId: "",
  name: "",
  description: "",
  version: 0,
  nodes: [],
  edges: [],
  revision: 0,
  savedRevision: 0,
  past: [],
  future: [],
  lastEdit: null,
  newNodeConfig: {},

  load: (flow) =>
    set({
      ...fromFlow(flow),
      flowId: flow.id,
      revision: 0,
      savedRevision: 0,
      past: [],
      future: [],
      lastEdit: null,
    }),

  restore: (doc) =>
    set((s) => {
      const restored = fromFlow({
        ...doc,
        id: s.flowId,
        version: s.version,
        createdAt: "",
        updatedAt: "",
      } as Flow);
      return {
        ...record(s),
        name: restored.name,
        description: restored.description,
        nodes: restored.nodes,
        edges: restored.edges,
        revision: s.revision + 1,
      };
    }),

  setNewNodeConfig: (newNodeConfig) => set({ newNodeConfig }),

  rename: (name) => set((s) => ({ ...record(s, "rename"), name, revision: s.revision + 1 })),

  addNode: (type, position) => {
    const nodeType = getNodeType(type);
    if (!nodeType) return undefined;
    const node: EditorNode = {
      id: crypto.randomUUID(),
      type: "flow",
      position,
      selected: true,
      data: { nodeType: type, config: newConfig(nodeType.defaultConfig, get().newNodeConfig) },
      ...(nodeType.container ? graph.CONTAINER_SIZE : {}),
    };
    set((s) => ({
      ...record(s),
      nodes: [...s.nodes.map(unselect), node],
      revision: s.revision + 1,
    }));
    return node.id;
  },

  updateConfig: (id, key, value, also) =>
    set((s) => {
      const nodes = s.nodes.map((n) =>
        n.id === id && n.type === "flow"
          ? { ...n, data: { ...n.data, config: { ...n.data.config, [key]: value, ...also } } }
          : n,
      );
      return {
        ...record(s, `config:${id}:${key}`),
        nodes,
        edges: withoutInvalidEdges(nodes, s.edges),
        revision: s.revision + 1,
      };
    }),

  updateSettings: (id, patch) =>
    set((s) => ({
      ...record(s, `settings:${id}:${Object.keys(patch).join(",")}`),
      nodes: s.nodes.map((n) => {
        if (n.id !== id || n.type !== "flow") return n;
        const defaults = getNodeType(n.data.nodeType)?.defaultSettings;
        const current = n.data.settings ?? defaults;
        if (!current) return n;
        return { ...n, data: { ...n.data, settings: { ...current, ...patch } } };
      }),
      revision: s.revision + 1,
    })),

  setFrameLabel: (id, label) =>
    set((s) => ({
      ...record(s, `label:${id}`),
      nodes: s.nodes.map((n) =>
        n.id === id && n.type === "frame" ? { ...n, data: { label } } : n,
      ),
      revision: s.revision + 1,
    })),

  onNodesChange: (changes) =>
    set((s) => {
      const key = editKey(changes);
      const nodes = applyNodeChanges(changes, s.nodes);
      return key === null ? { nodes } : { ...record(s, key), nodes, revision: s.revision + 1 };
    }),

  onEdgesChange: (changes) =>
    set((s) => {
      const edits = changes.some((c) => c.type !== "select");
      const edges = applyEdgeChanges(changes, s.edges);
      return edits ? { ...record(s), edges, revision: s.revision + 1 } : { edges };
    }),

  connect: (connection) => {
    const { nodes, edges } = get();
    if (!checkConnection(connection, nodes, edges).ok) return false;
    set((s) => ({
      ...record(s),
      edges: [...s.edges, { id: crypto.randomUUID(), ...connection }],
      revision: s.revision + 1,
    }));
    return true;
  },

  dropNodes: (ids) => {
    const dragged = new Set(ids);
    let nodes = get().nodes;
    for (const id of ids) {
      const node = nodes.find((n) => n.id === id);
      // Children move with a dragged parent and keep their place inside it.
      if (!node || (node.parentId && dragged.has(node.parentId))) continue;
      const target = graph.findDropTarget(node, nodes);
      if (target !== (node.parentId ?? null)) nodes = graph.reparent(nodes, id, target);
      if (target) nodes = graph.fitToParent(nodes, id);
    }
    if (nodes === get().nodes) return 0;
    const before = get().edges;
    const edges = withoutInvalidEdges(nodes, before);
    // The drag already recorded a history entry, so undo restores the old parent too.
    set((s) => ({ nodes, edges, revision: s.revision + 1 }));
    return before.length - edges.length;
  },

  deleteSelection: () =>
    set((s) => {
      if (!s.nodes.some((n) => n.selected) && !s.edges.some((e) => e.selected)) return {};
      return {
        ...record(s),
        ...graph.deleteSelection(s.nodes, s.edges),
        revision: s.revision + 1,
      };
    }),

  paste: (clip) =>
    set((s) => ({
      ...record(s),
      nodes: [...s.nodes.map(unselect), ...clip.nodes],
      edges: [...s.edges.map((e) => (e.selected ? { ...e, selected: false } : e)), ...clip.edges],
      revision: s.revision + 1,
    })),

  group: () => {
    const nodes = graph.groupSelection(get().nodes);
    if (!nodes) return false;
    set((s) => ({ ...record(s), nodes, revision: s.revision + 1 }));
    return true;
  },

  ungroup: () => {
    const frames = new Set(
      get()
        .nodes.filter((n) => n.selected && n.type === "frame")
        .map((n) => n.id),
    );
    if (frames.size === 0) return false;
    set((s) => ({ ...record(s), nodes: graph.ungroup(s.nodes, frames), revision: s.revision + 1 }));
    return true;
  },

  beginLayout: () => set((s) => record(s)),

  applyLayout: (targets) =>
    set((s) => ({
      nodes: s.nodes.map((n) => {
        const t = targets.get(n.id);
        if (!t) return n;
        return {
          ...n,
          position: t.position,
          ...(t.width !== undefined ? { width: t.width } : {}),
          ...(t.height !== undefined ? { height: t.height } : {}),
        };
      }),
      revision: s.revision + 1,
    })),

  undo: () =>
    set((s) => {
      const previous = s.past.at(-1);
      if (!previous) return {};
      return {
        ...previous,
        past: s.past.slice(0, -1),
        future: [snapshot(s), ...s.future],
        lastEdit: null,
        revision: s.revision + 1,
      };
    }),

  redo: () =>
    set((s) => {
      const next = s.future[0];
      if (!next) return {};
      return {
        ...next,
        past: [...s.past, snapshot(s)],
        future: s.future.slice(1),
        lastEdit: null,
        revision: s.revision + 1,
      };
    }),

  markSaved: (version, revision) => set({ version, savedRevision: revision }),
}));

export const isDirty = (s: Pick<EditorState, "revision" | "savedRevision">) =>
  s.revision !== s.savedRevision;
