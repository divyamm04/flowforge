import { describe, expect, it } from "vitest";
import { frame, ids, node } from "@/test/fixtures";
import type { EditorNode } from "@/stores/document";
import {
  copySelection,
  deleteSelection,
  findDropTarget,
  groupSelection,
  instantiate,
  fitToParent,
  parseClip,
  reparent,
  CLIP_MARKER,
} from "./graph";

const at = (x: number, y: number) => ({ position: { x, y } });

describe("reparent", () => {
  it("keeps the on-screen position and puts parents first", () => {
    const nodes: EditorNode[] = [node("a", "text_input", at(150, 120)), frame("f", at(100, 100))];
    const moved = reparent(nodes, "a", "f");
    expect(ids(moved)).toEqual(["f", "a"]);
    expect(moved[1]).toMatchObject({ parentId: "f", position: { x: 50, y: 20 } });
    const back = reparent(moved, "a", null);
    expect(back.find((n) => n.id === "a")).toMatchObject({ position: { x: 150, y: 120 } });
    expect(back.find((n) => n.id === "a")!.parentId).toBeUndefined();
  });
});

describe("findDropTarget", () => {
  const nodes: EditorNode[] = [
    frame("f", { ...at(0, 0), width: 1000, height: 800 }),
    node("loop", "loop", { ...at(100, 100), width: 500, height: 300, parentId: "f" }),
    node("a", "text_input", { ...at(250, 250), width: 200, height: 100 }),
  ];
  it("picks the innermost container", () => {
    expect(findDropTarget(nodes[2]!, nodes)).toBe("loop");
  });
  it("never nests a loop in a loop or a frame anywhere", () => {
    const loop2 = node("loop2", "loop", { ...at(200, 200), width: 100, height: 100 });
    expect(findDropTarget(loop2, [...nodes, loop2])).toBe("f");
    const f2 = frame("f2", { ...at(150, 150), width: 50, height: 50 });
    expect(findDropTarget(f2, [...nodes, f2])).toBeNull();
  });
});

describe("delete", () => {
  it("keeps a deleted frame's contents and removes a deleted loop's", () => {
    const nodes: EditorNode[] = [
      frame("f", { ...at(10, 10), selected: true }),
      node("loop", "loop", { selected: true }),
      node("a", "text_input", { parentId: "f", ...at(5, 5) }),
      node("b", "text_input", { parentId: "loop" }),
    ];
    const result = deleteSelection(nodes, []);
    expect(ids(result.nodes)).toEqual(["a"]);
    expect(result.nodes[0]).toMatchObject({ position: { x: 15, y: 15 } });
  });
});

describe("group", () => {
  it("wraps selected top-level nodes in a frame placed first", () => {
    const nodes: EditorNode[] = [
      node("a", "text_input", { ...at(100, 100), selected: true }),
      node("b", "text_input", { ...at(400, 100), selected: true }),
      node("c", "text_input", at(900, 900)),
    ];
    const grouped = groupSelection(nodes)!;
    const [f, a] = grouped;
    expect(f!.type).toBe("frame");
    expect(a).toMatchObject({ parentId: f!.id });
    expect(a!.position.x + f!.position.x).toBe(100);
    expect(grouped.find((n) => n.id === "c")!.parentId).toBeUndefined();
  });
});

describe("copy and paste", () => {
  it("copies children with their loop", () => {
    const nodes: EditorNode[] = [
      node("loop", "loop", { ...at(100, 100), selected: true }),
      node("in", "text_output", { parentId: "loop", ...at(10, 10) }),
      node("lone", "text_input", { parentId: "loop", ...at(20, 20), selected: true }),
    ];
    expect(ids(copySelection(nodes, [])!.nodes)).toEqual(["loop", "in", "lone"]);
  });

  it("keeps a lone child in its parent when that parent exists, else detaches it", () => {
    const nodes: EditorNode[] = [
      node("loop", "loop", at(100, 100)),
      node("lone", "text_input", { parentId: "loop", ...at(20, 20), selected: true }),
    ];
    const clip = copySelection(nodes, [])!;
    const here = instantiate(clip, 40, nodes).nodes[0]!;
    expect(here).toMatchObject({ parentId: "loop", position: { x: 60, y: 60 } });
    const elsewhere = instantiate(clip, 40, []).nodes[0]!;
    expect(elsewhere.parentId).toBeUndefined();
    expect(elsewhere.position).toEqual({ x: 160, y: 160 });
  });

  it("fits a dropped child inside its parent", () => {
    const nodes: EditorNode[] = [
      node("loop", "loop", { width: 500, height: 300 }),
      node("c", "llm", { parentId: "loop", ...at(10, 250), width: 240, height: 110 }),
    ];
    const [loop, child] = fitToParent(nodes, "c");
    expect(child!.position).toEqual({ x: 150, y: 250 });
    expect(loop).toMatchObject({ width: 540, height: 384 });
  });

  it("gives pasted nodes fresh ids and keeps their links", () => {
    const nodes: EditorNode[] = [
      node("loop", "loop", { selected: true }),
      node("in", "text_output", { parentId: "loop" }),
    ];
    const clip = copySelection(nodes, [
      { id: "e", source: "loop", sourceHandle: "item", target: "in", targetHandle: "text" },
    ])!;
    const pasted = instantiate(clip, 40);
    const [loop, child] = pasted.nodes;
    expect(loop!.id).not.toBe("loop");
    expect(child!.parentId).toBe(loop!.id);
    expect(pasted.edges[0]).toMatchObject({ source: loop!.id, target: child!.id });
    expect(loop!.position).toEqual({ x: 40, y: 40 });
  });

  it("only accepts clipboard text it wrote", () => {
    expect(parseClip("hello")).toBeNull();
    expect(
      parseClip(
        JSON.stringify({
          marker: CLIP_MARKER,
          nodes: [{ id: "x", type: "flow", data: { nodeType: "nope" } }],
          edges: [],
        }),
      ),
    ).toBeNull();
    const ok = { marker: CLIP_MARKER, nodes: [node("x", "merge")], edges: [], absolute: {} };
    expect(parseClip(JSON.stringify(ok))?.nodes).toHaveLength(1);
  });
});
