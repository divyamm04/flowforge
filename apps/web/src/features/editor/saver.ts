import type { Flow, FlowUpdate } from "@flowforge/shared";
import type { Viewport } from "@xyflow/react";
import { ApiError } from "@/lib/api";
import { toUpdate } from "@/stores/document";
import { isDirty, useEditor } from "@/stores/editor";

export type SaveStatus = "idle" | "saving" | "error" | "conflict" | "unnamed";

export const AUTOSAVE_DELAY_MS = 1200;
const RETRY_DELAY_MS = 5000;

/**
 * Saves the editor document. At most one request is in flight; edits made meanwhile are saved
 * right after it. A 409 conflict stops all saving, so another tab's work is never overwritten.
 */
export class FlowSaver {
  status: SaveStatus = "idle";
  private listeners = new Set<() => void>();
  private inFlight = false;
  private queued: boolean | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly flowId: string,
    private readonly send: (update: FlowUpdate) => Promise<Flow>,
    private readonly getViewport: () => Viewport,
    private readonly onSaved: (checkpoint: boolean) => void = () => {},
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = () => this.status;

  get busy() {
    return this.inFlight || this.timer !== undefined;
  }

  schedule(delay = AUTOSAVE_DELAY_MS) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.save(false);
    }, delay);
  }

  async save(checkpoint: boolean): Promise<void> {
    if (this.status === "conflict") return;
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.inFlight) {
      this.queued = (this.queued ?? false) || checkpoint;
      return;
    }
    const state = useEditor.getState();
    if (state.flowId !== this.flowId || (!isDirty(state) && !checkpoint)) return;
    if (!state.name.trim()) return this.setStatus("unnamed");

    this.inFlight = true;
    this.setStatus("saving");
    try {
      const saved = await this.send(toUpdate(state, this.getViewport(), checkpoint));
      if (useEditor.getState().flowId === this.flowId)
        useEditor.getState().markSaved(saved.version, state.revision);
      this.setStatus("idle");
      this.onSaved(checkpoint);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) this.setStatus("conflict");
      else {
        this.setStatus("error");
        this.schedule(RETRY_DELAY_MS);
      }
    } finally {
      this.inFlight = false;
      const queued = this.queued;
      this.queued = null;
      if (queued !== null) void this.save(queued);
    }
  }

  /**
   * Saves now and waits until the server has every edit, for actions that read the saved flow,
   * such as a run. Resolves false when saving is blocked or failed.
   */
  async flush(): Promise<boolean> {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (this.status === "conflict" || !useEditor.getState().name.trim()) return false;
      if (this.inFlight) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      if (!isDirty(useEditor.getState())) {
        clearTimeout(this.timer);
        this.timer = undefined;
        return true;
      }
      await this.save(false);
      if (this.status === "error") return false;
    }
    return false;
  }

  dispose() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.listeners.clear();
  }

  private setStatus(status: SaveStatus) {
    this.status = status;
    for (const listener of this.listeners) listener();
  }
}
