import type { Flow } from "@flowforge/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { toUpdate } from "./document";
import { useEditor } from "./editor";

const viewport = { x: 1, y: 2, zoom: 0.5 };
const flow: Flow = {
  id: "f",
  name: "Demo",
  description: "",
  version: 3,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  viewport,
  nodes: [
    { id: "a", type: "text_input", position: { x: 0, y: 0 }, config: { text: "hi" } },
    { id: "b", type: "text_output", position: { x: 9, y: 9 }, config: {} },
  ],
  edges: [{ id: "e", source: "a", sourcePort: "text", target: "b", targetPort: "text" }],
};

const dirty = () => useEditor.getState().revision !== useEditor.getState().savedRevision;

describe("editor store", () => {
  beforeEach(() => useEditor.getState().load(flow));

  it("round-trips a flow", () => {
    expect(toUpdate(useEditor.getState(), viewport)).toEqual({
      name: "Demo",
      description: "",
      expectedVersion: 3,
      viewport,
      nodes: flow.nodes,
      edges: flow.edges,
    });
  });

  it("treats selection as not an edit, and moving as one", () => {
    const { onNodesChange } = useEditor.getState();
    onNodesChange([{ type: "select", id: "a", selected: true }]);
    expect(dirty()).toBe(false);
    onNodesChange([{ type: "position", id: "a", position: { x: 5, y: 5 } }]);
    expect(dirty()).toBe(true);
  });

  it("stays dirty when an edit lands during a save", () => {
    useEditor.getState().rename("One");
    const savingRevision = useEditor.getState().revision;
    useEditor.getState().rename("Two");
    useEditor.getState().markSaved(4, savingRevision);
    expect(dirty()).toBe(true);
    expect(useEditor.getState().version).toBe(4);
  });

  it("gives each new node its own config", () => {
    const { addNode } = useEditor.getState();
    addNode("classifier", { x: 0, y: 0 });
    addNode("classifier", { x: 0, y: 0 });
    const [first, second] = useEditor.getState().nodes.slice(-2);
    expect(first!.data.config).toEqual(second!.data.config);
    expect(first!.data.config.labels).not.toBe(second!.data.config.labels);
  });

  it("refuses an invalid connection", () => {
    const c = { source: "a", sourceHandle: "text", target: "b", targetHandle: "text" };
    expect(useEditor.getState().connect(c)).toBe(false);
    expect(useEditor.getState().edges).toHaveLength(1);
  });
});
