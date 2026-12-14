import { describe, expect, it } from "vitest";
import { FLOW_FORMAT, parseFlowFile, toFlowFile } from "./flow-file";

const update = {
  name: "Demo",
  description: "",
  expectedVersion: 3,
  checkpoint: false,
  nodes: [],
  edges: [],
  frames: [],
  viewport: { x: 0, y: 0, zoom: 1 },
};

describe("flow files", () => {
  it("export without editor-only fields, and import again", () => {
    const file = toFlowFile(update, new Date("2026-01-01T00:00:00Z"));
    expect(file.format).toBe(FLOW_FORMAT);
    expect(file.flow).not.toHaveProperty("expectedVersion");
    expect(file.flow).not.toHaveProperty("checkpoint");
    expect(parseFlowFile(JSON.stringify(file))).toEqual(file.flow);
  });

  it("also accept a bare flow document", () => {
    expect(parseFlowFile(JSON.stringify({ name: "x", nodes: [] })).name).toBe("x");
  });

  it("explain what is wrong with other files", () => {
    expect(() => parseFlowFile("not json")).toThrow("not JSON");
    expect(() => parseFlowFile('{"hello": 1}')).toThrow("not a FlowForge flow");
  });
});
