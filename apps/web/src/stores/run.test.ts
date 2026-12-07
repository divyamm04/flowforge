import type { RunEvent } from "@flowforge/shared";
import { describe, expect, it } from "vitest";
import { applyEvent, IDLE, type RunState } from "./run";

let seq = 0;
function event(
  type: RunEvent["type"],
  nodeId?: string,
  payload: RunEvent["payload"] = {},
): RunEvent {
  seq += 1;
  return { runId: "r", seq, ts: 0, type, nodeId: nodeId ?? null, edgeId: null, payload };
}

const play = (events: RunEvent[], from: RunState = IDLE) => events.reduce(applyEvent, from);

describe("applyEvent", () => {
  it("streams tokens into a node, then shows its output", () => {
    seq = 0;
    const streaming = play([
      event("run_started"),
      event("node_queued", "llm"),
      event("node_started", "llm"),
      event("node_token", "llm", { text: "Hello" }),
      event("node_token", "llm", { text: " Ada" }),
    ]);
    expect(streaming.status).toBe("running");
    expect(streaming.nodes.llm).toEqual({ status: "running", text: "Hello Ada" });

    const done = play(
      [
        event("node_succeeded", "llm", { outputs: { text: "Hello Ada!" } }),
        event("run_finished", undefined, {
          status: "succeeded",
          durationMs: 1200,
          tokensIn: 5,
          tokensOut: 3,
        }),
      ],
      streaming,
    );
    expect(done.nodes.llm).toMatchObject({ status: "succeeded", text: "Hello Ada!" });
    expect(done.status).toBe("succeeded");
    expect(done.summary).toEqual({ durationMs: 1200, tokensIn: 5, tokensOut: 3 });
  });

  it("restarts the text when a node retries and keeps errors", () => {
    seq = 0;
    const state = play([
      event("node_started", "llm"),
      event("node_token", "llm", { text: "partial" }),
      event("node_retrying", "llm", { error: "429 Too Many Requests" }),
    ]);
    expect(state.nodes.llm).toEqual({
      status: "retrying",
      text: "",
      error: "429 Too Many Requests",
    });
    const failed = play([event("node_failed", "llm", { error: "Key rejected" })], state);
    expect(failed.nodes.llm).toMatchObject({ status: "failed", error: "Key rejected" });
  });

  it("explains skipped nodes", () => {
    seq = 0;
    const state = play([event("node_skipped", "out", { reason: "upstream_failed" })]);
    expect(state.nodes.out).toMatchObject({
      status: "skipped",
      error: "Skipped: an earlier node failed",
    });
  });

  it("ignores an event it has already applied", () => {
    seq = 0;
    const token = event("node_token", "llm", { text: "once" });
    const state = play([token, token]);
    expect(state.nodes.llm?.text).toBe("once");
  });

  it("treats an unexpected final status as a failure", () => {
    seq = 0;
    expect(play([event("run_finished", undefined, { status: "weird" })]).status).toBe("failed");
  });

  it("keeps the reason a run failed when no node failed", () => {
    seq = 0;
    const error = "The worker stopped while this run was in progress. Run the flow again.";
    const done = play([event("run_finished", undefined, { status: "failed", error })]);
    expect(done.status).toBe("failed");
    expect(done.summary?.error).toBe(error);
  });
});
