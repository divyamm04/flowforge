import type { Flow, FlowUpdate } from "@flowforge/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { useEditor } from "@/stores/editor";
import { flowFixture } from "@/test/fixtures";
import { FlowSaver } from "./saver";

const viewport = () => ({ x: 0, y: 0, zoom: 1 });

function deferred() {
  let resolve!: (flow: Flow) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Flow>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("FlowSaver", () => {
  beforeEach(() => useEditor.getState().load(flowFixture()));

  it("runs one save at a time and saves edits made meanwhile", async () => {
    const calls: FlowUpdate[] = [];
    const pending = [deferred(), deferred()];
    const saver = new FlowSaver(
      "f",
      (u) => (calls.push(u), pending[calls.length - 1]!.promise),
      viewport,
    );
    useEditor.getState().rename("One");
    const first = saver.save(false);
    useEditor.getState().rename("Two");
    await saver.save(true);
    expect(calls).toHaveLength(1);
    pending[0]!.resolve({ ...flowFixture(), version: 4 });
    await first;
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ name: "Two", expectedVersion: 4, checkpoint: true });
    pending[1]!.resolve({ ...flowFixture(), version: 5 });
    await vi.waitFor(() => expect(saver.status).toBe("idle"));
    expect(useEditor.getState().revision).toBe(useEditor.getState().savedRevision);
  });

  it("stops saving after a conflict", async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(409, "conflict"));
    const saver = new FlowSaver("f", send, viewport);
    useEditor.getState().rename("One");
    await saver.save(false);
    expect(saver.status).toBe("conflict");
    useEditor.getState().rename("Two");
    await saver.save(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("flush waits for a save in flight and then saves later edits", async () => {
    const calls: FlowUpdate[] = [];
    const pending = [deferred(), deferred()];
    const saver = new FlowSaver(
      "f",
      (u) => (calls.push(u), pending[calls.length - 1]!.promise),
      viewport,
    );
    useEditor.getState().rename("One");
    void saver.save(false);
    useEditor.getState().rename("Two");
    let flushed: boolean | undefined;
    void saver.flush().then((ok) => (flushed = ok));
    pending[0]!.resolve({ ...flowFixture(), version: 4 });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(flushed).toBeUndefined();
    pending[1]!.resolve({ ...flowFixture(), version: 5 });
    await vi.waitFor(() => expect(flushed).toBe(true));
    expect(calls[1]).toMatchObject({ name: "Two" });
  });

  it("flush reports a save it cannot make", async () => {
    const saver = new FlowSaver(
      "f",
      vi.fn().mockRejectedValue(new ApiError(500, "down")),
      viewport,
    );
    useEditor.getState().rename("One");
    expect(await saver.flush()).toBe(false);
    useEditor.getState().rename(" ");
    expect(await saver.flush()).toBe(false);
    saver.dispose();
  });

  it("does not save an unnamed flow", async () => {
    const send = vi.fn();
    const saver = new FlowSaver("f", send, viewport);
    useEditor.getState().rename("  ");
    await saver.save(false);
    expect(saver.status).toBe("unnamed");
    expect(send).not.toHaveBeenCalled();
  });
});
