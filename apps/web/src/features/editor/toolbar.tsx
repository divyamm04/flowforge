"use client";

import {
  ArrowLeft,
  Command as CommandIcon,
  Keyboard,
  LayoutDashboard,
  Play,
  Redo2,
  Save,
  Square,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme";
import { isDirty, useEditor } from "@/stores/editor";
import { isRunning, useRun } from "@/stores/run";
import type { RunLimits } from "@flowforge/shared";
import { RunHistory } from "./run-history";
import { RunLimitsMenu } from "./run-limits";
import type { SaveStatus } from "./saver";

const ICON_BUTTON =
  "rounded-md p-2 text-muted hover:bg-raised hover:text-text disabled:opacity-40 disabled:hover:bg-transparent";

function StatusText({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  const dirty = useEditor(isDirty);
  if (status === "conflict")
    return (
      <span role="alert" className="flex items-center gap-2 text-sm text-danger">
        Changed in another tab. Saving is paused.
        <button onClick={() => window.location.reload()} className="underline">
          Reload
        </button>
      </span>
    );
  if (status === "error")
    return (
      <span role="alert" className="flex items-center gap-2 text-sm text-danger">
        Not saved. Retrying…
        <button onClick={onRetry} className="underline">
          Retry now
        </button>
      </span>
    );
  if (status === "unnamed")
    return <span className="text-sm text-danger">Name the flow to save it</span>;
  const text = status === "saving" ? "Saving…" : dirty ? "Unsaved changes" : "Saved";
  return <span className="text-sm text-muted">{text}</span>;
}

export function Toolbar({
  flowId,
  limits,
  status,
  onSave,
  onLayout,
  onPalette,
  onShortcuts,
  onRun,
  onStop,
  readOnly = false,
  onPreview,
}: {
  flowId: string;
  limits: RunLimits;
  status: SaveStatus;
  onSave: () => void;
  onRun: () => void;
  onStop: () => void;
  onLayout: () => void;
  onPalette: () => void;
  onShortcuts: () => void;
  /** Examples and others' flows: no saving or real runs, only a preview. */
  readOnly?: boolean;
  onPreview?: () => void;
}) {
  const name = useEditor((s) => s.name);
  const rename = useEditor((s) => s.rename);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const dirty = useEditor(isDirty);
  const running = useRun(isRunning);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
      <Link
        href="/flows"
        aria-label="All flows"
        onNavigate={(e) => {
          if (dirty && !window.confirm("Some changes are not saved yet. Leave anyway?"))
            e.preventDefault();
        }}
        className={ICON_BUTTON}
      >
        <ArrowLeft size={18} aria-hidden />
      </Link>
      <input
        aria-label="Flow name"
        value={name}
        maxLength={120}
        onChange={(e) => rename(e.target.value)}
        className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 font-medium hover:bg-raised"
      />
      {readOnly ? (
        <span className="hidden text-sm text-muted sm:inline">Read-only</span>
      ) : (
        <StatusText status={status} onRetry={onSave} />
      )}
      {/* Editing tools that need a keyboard and room; phones get the run buttons only. */}
      <div className="hidden items-center gap-2 md:flex">
        <div className="mx-1 h-6 w-px bg-line" aria-hidden />
        <button
          onClick={undo}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className={ICON_BUTTON}
        >
          <Undo2 size={17} aria-hidden />
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          className={ICON_BUTTON}
        >
          <Redo2 size={17} aria-hidden />
        </button>
        <button
          onClick={onLayout}
          aria-label="Auto-layout"
          title="Auto-layout (Shift+L)"
          className={ICON_BUTTON}
        >
          <LayoutDashboard size={17} aria-hidden />
        </button>
        <button
          onClick={onPalette}
          aria-label="Command palette"
          title="Command palette (Ctrl+K)"
          className={ICON_BUTTON}
        >
          <CommandIcon size={17} aria-hidden />
        </button>
        <button
          onClick={onShortcuts}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          className={ICON_BUTTON}
        >
          <Keyboard size={17} aria-hidden />
        </button>
        <ThemeToggle className={ICON_BUTTON} />
        {!readOnly && (
          <>
            <RunLimitsMenu flowId={flowId} initial={limits} className={ICON_BUTTON} />
            <RunHistory flowId={flowId} className={ICON_BUTTON} />
          </>
        )}
      </div>
      {readOnly ? (
        <button
          onClick={onPreview}
          disabled={running}
          title="Watch a simulated run. No model is called."
          className="flex items-center justify-center gap-2 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent disabled:opacity-60"
        >
          <Play size={14} fill="currentColor" aria-hidden /> Preview
        </button>
      ) : (
        <ToolbarRunButtons
          status={status}
          running={running}
          onSave={onSave}
          onRun={onRun}
          onStop={onStop}
        />
      )}
    </header>
  );
}

function ToolbarRunButtons({
  status,
  running,
  onSave,
  onRun,
  onStop,
}: {
  status: SaveStatus;
  running: boolean;
  onSave: () => void;
  onRun: () => void;
  onStop: () => void;
}) {
  return (
    <>
      <button
        onClick={onSave}
        disabled={status === "saving" || status === "conflict"}
        title="Save a checkpoint (Ctrl+S)"
        className="ml-1 flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-raised disabled:opacity-60"
      >
        <Save size={15} aria-hidden /> Save
      </button>
      {running ? (
        <button
          onClick={onStop}
          title="Stop the run"
          className="flex w-20 items-center justify-center gap-2 rounded-md border border-danger px-3 py-1.5 text-sm font-medium text-danger hover:bg-raised"
        >
          <Square size={13} fill="currentColor" aria-hidden /> Stop
        </button>
      ) : (
        <button
          onClick={onRun}
          disabled={status === "conflict"}
          title="Run the flow (Ctrl+Enter)"
          className="flex w-20 items-center justify-center gap-2 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent disabled:opacity-60"
        >
          <Play size={14} fill="currentColor" aria-hidden /> Run
        </button>
      )}
    </>
  );
}
