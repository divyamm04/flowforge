import ELK from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import { edge, frame, node } from "@/test/fixtures";
import type { EditorNode } from "@/stores/document";
import { fromElkGraph, interpolate, toElkGraph } from "./layout";

const size = { width: 240, height: 110 };

describe("auto-layout", () => {
  it("lays a chain out left to right and keeps loop children inside the loop", async () => {
    const nodes: EditorNode[] = [
      frame("g"),
      node("loop", "loop", { width: 500, height: 300 }),
      node("a", "text_input", { ...size, parentId: "g" }),
      node("b", "text_splitter", size),
      node("c", "llm", { ...size, parentId: "loop" }),
    ];
    const edges = [
      edge("a", "text", "b", "text"),
      edge("b", "documents", "loop", "items"),
      edge("loop", "item", "c", "input"),
      edge("c", "text", "loop", "result"),
      edge("x", "text", "b", "text"), // a stale edge is skipped, not fatal
    ];
    const result = fromElkGraph(await new ELK().layout(toElkGraph(nodes, edges)));
    const abs = (id: string) => {
      const own = result.get(id)!.position;
      const parent = nodes.find((n) => n.id === id)!.parentId;
      const base = parent ? result.get(parent)!.position : { x: 0, y: 0 };
      return { x: own.x + base.x, y: own.y + base.y };
    };
    expect(abs("a").x).toBeLessThan(abs("b").x);
    expect(abs("b").x).toBeLessThan(abs("loop").x);
    const loop = result.get("loop")!;
    const child = result.get("c")!;
    expect(child.position.x).toBeGreaterThan(0);
    expect(child.position.x + size.width).toBeLessThanOrEqual(loop.width!);
    expect(result.get("g")!.width).toBeGreaterThan(size.width);
    expect(result.get("a")!.width).toBeUndefined();
  });

  it("interpolates positions and sizes", () => {
    const start = new Map([["n", { position: { x: 0, y: 0 }, width: 100 }]]);
    const end = new Map([["n", { position: { x: 100, y: 50 }, width: 300 }]]);
    expect(interpolate(start, end, 0.5).get("n")).toEqual({
      position: { x: 50, y: 25 },
      width: 200,
    });
  });
});
