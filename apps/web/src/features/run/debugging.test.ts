import type { RunEvent } from "@flowforge/shared";
import { describe, expect, it } from "vitest";
import { applyEvent, IDLE, isRunning } from "@/stores/run";
import { countAt, relativeTimes, shownAt, stateAfter } from "./replay";
import { valueKind } from "./value-view";

let seq = 0;
const event = (ts: number, type: RunEvent["type"], nodeId: string | null = null, payload = {}) => ({
  runId: "r",
  seq: ++seq,
  ts,
  type,
  nodeId,
  edgeId: null,
  payload,
});

describe("replay", () => {
  seq = 0;
  const events: RunEvent[] = [
    event(100, "run_started"),
    event(100.2, "node_started", "a"),
    event(101, "node_succeeded", "a", { outputs: { text: "hi" } }),
    event(101, "node_started", "b"),
    event(103, "node_failed", "b", { error: "boom" }),
    event(103.1, "run_finished", null, { status: "failed" }),
  ];
  const times = relativeTimes(events);

  it("measures time from the first event", () => {
    expect(times).toEqual([0, expect.closeTo(0.2), 1, 1, 3, expect.closeTo(3.1)]);
  });

  it("counts the events that happened by a moment", () => {
    expect(countAt(times, -1)).toBe(0);
    expect(countAt(times, 0)).toBe(1);
    expect(countAt(times, 1)).toBe(4); // both events at 1s have happened
    expect(countAt(times, 2.9)).toBe(4);
    expect(countAt(times, 99)).toBe(6);
  });

  it("shows only the run starting at the very start", () => {
    const instant = relativeTimes([event(5, "run_started"), event(5, "node_succeeded", "a")]);
    expect(countAt(instant, 0)).toBe(2);
    // A run that took no time at all: its start is also its end, so it shows the result.
    expect(shownAt(instant, 0)).toBe(2);
    expect(shownAt(times, 0)).toBe(1);
    expect(shownAt(times, 3.1)).toBe(6);
  });

  it("rebuilds the canvas as it was at any moment", () => {
    const early = stateAfter(events, countAt(times, 1.5), "r");
    expect(early.nodes.a?.status).toBe("succeeded");
    expect(early.nodes.b?.status).toBe("running");
    expect(early.replaying).toBe(true);
    // A replay never counts as a live run, so Run and Re-run stay usable.
    expect(isRunning(early)).toBe(false);
    const end = stateAfter(events, events.length, "r");
    expect(end.status).toBe("failed");
    expect(end.nodes.b?.error).toBe("boom");
  });
});

describe("cached nodes", () => {
  it("show whether the result came from the cache or an earlier run", () => {
    seq = 0;
    const cached = applyEvent(IDLE, event(1, "node_cached", "a", { source: "cache" }));
    expect(cached.nodes.a).toMatchObject({ status: "cached", text: "Reused a cached result" });
    const reused = applyEvent(IDLE, event(1, "node_cached", "a", { source: "previous_run" }));
    expect(reused.nodes.a?.text).toBe("Reused from the earlier run");
  });
});

describe("valueKind", () => {
  it("picks a view for each kind of value", () => {
    expect(valueKind("# Title")).toBe("text");
    expect(valueKind([{ text: "a" }, { text: "b" }])).toBe("table");
    expect(valueKind([1, 2])).toBe("json");
    expect(valueKind({ a: 1 })).toBe("json");
    expect(valueKind({ __truncated__: true, bytes: 1, preview: "" })).toBe("truncated");
    expect(valueKind("")).toBe("empty");
    expect(valueKind(null)).toBe("empty");
  });
});
