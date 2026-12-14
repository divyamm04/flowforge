"use client";

import { CircleCheck, CircleX, LoaderCircle, Square, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { cancelRun, resetRun } from "@/features/editor/runner";
import { useEditor } from "@/stores/editor";
import {
  finishedNodes,
  isRunning,
  totalCost,
  totalTokens,
  useRun,
  type RunStatus,
} from "@/stores/run";
import { AnimatedNumber, formatInr, formatInt } from "./animated-number";
import { ReplayControls } from "./replay-controls";

const LABELS: Record<RunStatus, string> = {
  starting: "Starting",
  running: "Running",
  succeeded: "Finished",
  failed: "Failed",
  cancelled: "Stopped",
};

const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Ticks the elapsed time by writing the DOM ten times a second, not by re-rendering. */
function Elapsed({ running, finalMs }: { running: boolean; finalMs: number | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!running) {
      el.textContent = formatSeconds(finalMs ?? 0);
      return;
    }
    const started = performance.now();
    const timer = setInterval(() => {
      el.textContent = formatSeconds(performance.now() - started);
    }, 100);
    return () => clearInterval(timer);
  }, [running, finalMs]);
  return (
    <span ref={ref} className="w-12 text-right tabular-nums">
      0.0s
    </span>
  );
}

function StatusIcon({ status }: { status: RunStatus }) {
  if (status === "starting" || status === "running")
    return (
      <LoaderCircle
        size={15}
        className="animate-spin text-accent motion-reduce:animate-none"
        aria-hidden
      />
    );
  if (status === "succeeded") return <CircleCheck size={15} className="text-success" aria-hidden />;
  if (status === "failed") return <CircleX size={15} className="text-danger" aria-hidden />;
  return <Square size={13} className="text-muted" aria-hidden />;
}

/** The run's progress, time, tokens and cost, floating over the top of the canvas. */
export function RunBar() {
  const status = useRun((s) => s.status);
  const simulated = useRun((s) => s.simulated);
  const done = useRun(finishedNodes);
  const tokens = useRun(totalTokens);
  const cost = useRun(totalCost);
  const finalMs = useRun((s) => s.summary?.durationMs);
  const running = useRun(isRunning);
  const replaying = useRun((s) => s.replaying);
  const total = useEditor((s) => s.nodes.filter((n) => n.type === "flow").length);
  const progress = total ? Math.min(1, done / total) : 0;

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {status && (
          <motion.div
            key="run-bar"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="pointer-events-auto absolute top-3 left-1/2 z-10 w-[min(560px,calc(100%-32px))] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
          >
            <div role="status" className="flex items-center gap-3 px-3 py-2 text-sm">
              <StatusIcon status={status} />
              <span className="font-medium">
                {replaying && <span className="font-normal text-muted">Replay · </span>}
                {LABELS[status]}
                {simulated && <span className="font-normal text-muted"> (preview)</span>}
              </span>
              <span className="text-muted tabular-nums">
                {done}/{total} nodes
              </span>
              <span className="ml-auto flex items-center gap-3 text-muted">
                {!replaying && <Elapsed running={running} finalMs={finalMs} />}
                <span title="Tokens used">
                  <AnimatedNumber value={tokens} format={formatInt} /> tokens
                </span>
                <AnimatedNumber value={cost} format={formatInr} />
              </span>
              {running ? (
                <button
                  onClick={cancelRun}
                  className="flex items-center gap-1.5 rounded-md border border-danger px-2 py-1 text-xs font-medium text-danger hover:bg-raised"
                >
                  <Square size={10} fill="currentColor" aria-hidden /> Stop
                </button>
              ) : (
                <button
                  onClick={resetRun}
                  aria-label={replaying ? "Close the replay" : "Clear the run from the canvas"}
                  title={replaying ? "Close the replay" : "Clear the run from the canvas"}
                  className="rounded-md p-1 text-muted hover:bg-raised hover:text-text"
                >
                  <X size={15} aria-hidden />
                </button>
              )}
            </div>
            {replaying && <ReplayControls />}
            <div className="h-0.5 bg-raised" aria-hidden>
              <div
                className="h-full origin-left bg-accent transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${progress})` }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
