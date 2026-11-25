import { getNodeType, type Flow } from "@flowforge/shared";
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type XYPosition,
} from "@xyflow/react";
import { create } from "zustand";
import { checkConnection } from "@/features/editor/connections";
import { fromFlow, type EditorDocument, type EditorNode } from "./document";

interface EditorState extends EditorDocument {
  flowId: string;
  /** Bumped on every persistent edit, so a save knows whether edits arrived while it ran. */
  revision: number;
  savedRevision: number;
  load: (flow: Flow) => void;
  rename: (name: string) => void;
  addNode: (type: string, position: XYPosition) => void;
  onNodesChange: (changes: NodeChange<EditorNode>[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  connect: (connection: Connection) => boolean;
  markSaved: (version: number, revision: number) => void;
}

// Selecting and measuring also arrive as changes, but neither edits the document.
const isEdit = (change: { type: string }) =>
  change.type !== "select" && change.type !== "dimensions";

export const useEditor = create<EditorState>()((set, get) => ({
  flowId: "",
  name: "",
  description: "",
  version: 0,
  nodes: [],
  edges: [],
  revision: 0,
  savedRevision: 0,

  load: (flow) => set({ ...fromFlow(flow), flowId: flow.id, revision: 0, savedRevision: 0 }),

  rename: (name) => set((s) => ({ name, revision: s.revision + 1 })),

  addNode: (type, position) => {
    const nodeType = getNodeType(type);
    if (!nodeType) return;
    const node: EditorNode = {
      id: crypto.randomUUID(),
      type: "flow",
      position,
      selected: true,
      data: { nodeType: type, config: structuredClone(nodeType.defaultConfig) },
    };
    set((s) => ({
      nodes: [...s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node],
      revision: s.revision + 1,
    }));
  },

  onNodesChange: (changes) =>
    set((s) => ({
      nodes: applyNodeChanges(changes, s.nodes),
      revision: s.revision + (changes.some(isEdit) ? 1 : 0),
    })),

  onEdgesChange: (changes) =>
    set((s) => ({
      edges: applyEdgeChanges(changes, s.edges),
      revision: s.revision + (changes.some(isEdit) ? 1 : 0),
    })),

  connect: (connection) => {
    const { nodes, edges } = get();
    if (!checkConnection(connection, nodes, edges).ok) return false;
    set((s) => ({
      edges: [...s.edges, { id: crypto.randomUUID(), ...connection }],
      revision: s.revision + 1,
    }));
    return true;
  },

  markSaved: (version, revision) => set({ version, savedRevision: revision }),
}));
