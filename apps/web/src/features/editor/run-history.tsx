"use client";

import type { RunSummary } from "@flowforge/shared";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { isRunning, useRun } from "@/stores/run";
import { replayRun } from "./runner";

const STATUS: Record<RunSummary["status"], { label: string; className: string }> = {
  queued: { label: "Queued", className: "text-muted" },
  running: { label: "Running", className: "text-accent" },
  succeeded: { label: "Succeeded", className: "text-success" },
  failed: { label: "Failed", className: "text-danger" },
  cancelled: { label: "Stopped", className: "text-muted" },
};

export function describeRun(run: RunSummary): string {
  const parts: string[] = [];
  if (run.durationMs != null && run.status !== "queued")
    parts.push(`${(run.durationMs / 1000).toFixed(1)}s`);
  const tokens = run.tokensIn + run.tokensOut;
  if (tokens) parts.push(`${tokens} tokens`);
  return parts.join(" · ");
}

function RunList({ flowId, onPick }: { flowId: string; onPick: (runId: string) => void }) {
  // Mounted only while the menu is open, so each opening shows the latest runs.
  const runs = useQuery({
    queryKey: ["runs", flowId],
    queryFn: () => api.listRuns(flowId),
    staleTime: 0,
  });
  const shown = useRun((s) => s.runId);
  if (runs.isPending) return <p className="px-3 py-2 text-sm text-muted">Loading runs…</p>;
  if (runs.isError) return <p className="px-3 py-2 text-sm text-danger">Could not load runs</p>;
  if (!runs.data.length)
    return <p className="px-3 py-2 text-sm text-muted">No runs yet. Press Run to start one.</p>;
  return (
    <ul aria-label="Recent runs" className="max-h-80 overflow-y-auto py-1">
      {runs.data.map((run) => {
        const status = STATUS[run.status];
        return (
          <li key={run.id}>
            <button
              onClick={() => onPick(run.id)}
              aria-current={run.id === shown || undefined}
              title={run.error ?? undefined}
              className="flex w-full items-baseline gap-3 px-3 py-2 text-left text-sm hover:bg-raised aria-[current]:bg-raised"
            >
              <span className={`w-20 shrink-0 font-medium ${status.className}`}>
                {status.label}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {new Date(run.createdAt).toLocaleString()}
              </span>
              <span className="shrink-0 text-xs text-muted">{describeRun(run)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The flow's recent runs. Picking one shows its results on the canvas. */
export function RunHistory({ flowId, className }: { flowId: string; className: string }) {
  const [open, setOpen] = useState(false);
  const running = useRun(isRunning);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={running}
        aria-label="Run history"
        aria-expanded={open}
        title="Run history"
        className={className}
      >
        <History size={17} aria-hidden />
      </button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-2 w-96 rounded-lg border border-line bg-surface shadow-lg">
          <p className="border-b border-line px-3 py-2 text-xs font-medium text-muted">
            Recent runs. Pick one to see its results on the canvas.
          </p>
          <RunList
            flowId={flowId}
            onPick={(runId) => {
              setOpen(false);
              replayRun(runId);
            }}
          />
        </div>
      )}
    </div>
  );
}
