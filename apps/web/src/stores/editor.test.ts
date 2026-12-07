import { beforeEach, describe, expect, it, vi } from "vitest";
import { flowFixture } from "@/test/fixtures";
import { toUpdate } from "./document";
import { isDirty, useEditor } from "./editor";

const flow = flowFixture({
  frames: [
    {
      id: "g",
      label: "Inputs",
      position: { x: -50, y: -50 },
      size: { width: 400, height: 300 },
    },
  ],
  nodes: [
    {
      id: "a",
      type: "text_input",
      position: { x: 0, y: 0 },
      config: { text: "hi" },
      parentId: "g",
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
    {
      id: "loop",
      type: "loop",
      position: { x: 0, y: 400 },
      config: { concurrency: 3 },
      parentId: null,
      size: { width: 500, height: 300 },
      settings: null,
    },
  ],
});
const state = () => useEditor.getState();

describe("editor store", () => {
  beforeEach(() => {
    vi.useRealTimers();
    state().load(flow);
  });

  it("round-trips a flow, with parents before children", () => {
    expect(state().nodes.map((n) => n.id)).toEqual(["g", "loop", "a", "b"]);
    const update = toUpdate(state(), flow.viewport, true);
    expect(update).toMatchObject({ name: "Demo", expectedVersion: 3, checkpoint: true });
    expect(update.frames).toEqual(flow.frames);
    expect([...update.nodes].sort((x, y) => x.id.localeCompare(y.id))).toEqual(
      [...flow.nodes].sort((x, y) => x.id.localeCompare(y.id)),
    );
    expect(update.edges).toEqual(flow.edges);
  });

  it("treats selection as not an edit, and moving as one", () => {
    state().onNodesChange([{ type: "select", id: "a", selected: true }]);
    expect(isDirty(state())).toBe(false);
    expect(state().past).toHaveLength(0);
    state().onNodesChange([{ type: "position", id: "a", position: { x: 5, y: 5 } }]);
    expect(isDirty(state())).toBe(true);
  });

  it("stays dirty when an edit lands during a save", () => {
    state().rename("One");
    const savingRevision = state().revision;
    state().rename("Two");
    state().markSaved(4, savingRevision);
    expect(isDirty(state())).toBe(true);
    expect(state().version).toBe(4);
  });

  it("gives each new node its own config", () => {
    state().addNode("classifier", { x: 0, y: 0 });
    state().addNode("classifier", { x: 0, y: 0 });
    const [first, second] = state().nodes.slice(-2);
    if (first?.type !== "flow" || second?.type !== "flow") throw new Error("expected flow nodes");
    expect(first.data.config).toEqual(second.data.config);
    expect(first.data.config.labels).not.toBe(second.data.config.labels);
  });

  it("refuses an invalid connection", () => {
    const c = { source: "a", sourceHandle: "text", target: "b", targetHandle: "text" };
    expect(state().connect(c)).toBe(false);
    expect(state().edges).toHaveLength(1);
  });
});

describe("history", () => {
  beforeEach(() => state().load(flow));

  it("undoes and redoes discrete edits", () => {
    state().addNode("merge", { x: 0, y: 0 });
    state().deleteSelection();
    expect(state().nodes).toHaveLength(4);
    state().undo();
    expect(state().nodes).toHaveLength(5);
    state().undo();
    expect(state().nodes).toHaveLength(4);
    state().redo();
    expect(state().nodes).toHaveLength(5);
    expect(state().future).toHaveLength(1);
  });

  it("coalesces a burst of typing into one step", () => {
    vi.useFakeTimers();
    for (const text of ["h", "he", "hel", "hello"]) {
      state().updateConfig("a", "text", text);
      vi.advanceTimersByTime(200);
    }
    vi.advanceTimersByTime(2000);
    state().updateConfig("a", "text", "hello!");
    expect(state().past).toHaveLength(2);
    state().undo();
    state().undo();
    const a = state().nodes.find((n) => n.id === "a");
    expect(a?.type === "flow" && a.data.config.text).toBe("hi");
    vi.useRealTimers();
  });

  it("starts new nodes with the preferred provider, only where they have one", () => {
    state().setNewNodeConfig({ provider: "groq", model: "openai/gpt-oss-20b" });
    state().addNode("llm", { x: 0, y: 0 });
    state().addNode("text_input", { x: 0, y: 0 });
    const [llm, text] = state().nodes.slice(-2);
    expect(llm?.type === "flow" && llm.data.config).toMatchObject({
      provider: "groq",
      model: "openai/gpt-oss-20b",
      prompt: "{{input}}",
    });
    expect(text?.type === "flow" && text.data.config).toEqual({ text: "" });
    state().setNewNodeConfig({});
  });

  it("sets extra config keys in the same undo step", () => {
    state().addNode("llm", { x: 0, y: 0 });
    const llm = state().nodes.at(-1)!.id;
    const steps = state().past.length;
    state().updateConfig(llm, "provider", "groq", { model: "openai/gpt-oss-20b" });
    const config = () => {
      const node = state().nodes.find((n) => n.id === llm);
      return node?.type === "flow" ? node.data.config : {};
    };
    expect(config()).toMatchObject({ provider: "groq", model: "openai/gpt-oss-20b" });
    expect(state().past).toHaveLength(steps + 1);
    state().undo();
    expect(config()).toMatchObject({ provider: "ollama", model: "llama3.2:3b" });
  });

  it("drops edges to a template port when the template changes, and undo restores them", () => {
    state().addNode("llm", { x: 0, y: 0 });
    const llm = state().nodes.at(-1)!.id;
    expect(
      state().connect({ source: "a", sourceHandle: "text", target: llm, targetHandle: "input" }),
    ).toBe(true);
    state().updateConfig(llm, "prompt", "{{question}}");
    expect(state().edges.some((e) => e.target === llm)).toBe(false);
    state().undo();
    expect(state().edges.some((e) => e.target === llm)).toBe(true);
  });

  it("moves a node into a loop and removes edges that now cross its boundary", () => {
    state().onNodesChange([{ type: "position", id: "b", position: { x: 100, y: 500 } }]);
    expect(state().dropNodes(["b"])).toBe(1);
    expect(state().nodes.find((n) => n.id === "b")!.parentId).toBe("loop");
    state().undo();
    expect(state().nodes.find((n) => n.id === "b")!.parentId).toBeUndefined();
    expect(state().edges).toHaveLength(1);
  });
});
