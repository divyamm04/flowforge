"use client";

import { getNodeType, type NodeInspection, type NodeResult } from "@flowforge/shared";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { api } from "@/lib/api";
import { useEditor } from "@/stores/editor";
import { isRunning, useRun } from "@/stores/run";
import { formatInr, formatInt } from "./animated-number";
import { ValueView } from "./value-view";

const TABS = ["Output", "Input", "Logs", "Timing", "Tokens & cost"] as const;
type Tab = (typeof TABS)[number];

const seconds = (from?: number | null, to?: number | null) =>
  from && to ? `${(to - from).toFixed(2)}s` : "–";

function Ports({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values);
  if (entries.length === 0) return <p className="text-sm text-muted">Nothing</p>;
  return (
    <div className="space-y-4">
      {entries.map(([port, value]) => (
        <section key={port}>
          <h4 className="mb-1 text-xs font-medium text-muted">{port}</h4>
          <ValueView value={value} />
        </section>
      ))}
    </div>
  );
}

function Body({ tab, data, result }: { tab: Tab; data: NodeInspection; result?: NodeResult }) {
  switch (tab) {
    case "Output":
      if (result?.error) return <p className="text-sm text-danger">{result.error}</p>;
      return result ? (
        <>
          {result.cached && (
            <p className="mb-3 text-xs text-muted">
              Reused, not run: from the cache or an earlier run.
            </p>
          )}
          <Ports values={result.outputs} />
        </>
      ) : (
        <p className="text-sm text-muted">This node produced nothing in this run.</p>
      );
    case "Input":
      return result ? (
        <Ports values={result.inputs} />
      ) : (
        <p className="text-sm text-muted">No inputs were recorded.</p>
      );
    case "Logs":
      return data.logs.length ? (
        <ul className="space-y-1 font-mono text-xs">
          {data.logs.map((log, i) => (
            <li key={i} className={log.level === "warning" ? "text-danger" : ""}>
              <span className="text-muted">{new Date(log.ts * 1000).toLocaleTimeString()} </span>
              {log.iteration !== null && log.iteration !== undefined && (
                <span className="text-muted">[item {log.iteration}] </span>
              )}
              {log.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">This node logged nothing.</p>
      );
    case "Timing":
      return (
        <dl className="grid max-w-md grid-cols-2 gap-y-1 text-sm">
          <dt className="text-muted">Waited for a free slot</dt>
          <dd className="tabular-nums">{seconds(data.queuedAt, data.startedAt)}</dd>
          <dt className="text-muted">Ran for</dt>
          <dd className="tabular-nums">{seconds(data.startedAt, data.finishedAt)}</dd>
          <dt className="text-muted">Retries</dt>
          <dd>{data.retries.length}</dd>
          {data.retries.map((r) => (
            <dd key={r.attempt} className="col-span-2 text-xs text-muted">
              Attempt {r.attempt}: {r.error}. Waited {r.delaySeconds}s.
            </dd>
          ))}
        </dl>
      );
    case "Tokens & cost":
      return (
        <dl className="grid max-w-xs grid-cols-2 gap-y-1 text-sm">
          <dt className="text-muted">Tokens in</dt>
          <dd className="tabular-nums">{formatInt(data.tokensIn)}</dd>
          <dt className="text-muted">Tokens out</dt>
          <dd className="tabular-nums">{formatInt(data.tokensOut)}</dd>
          <dt className="text-muted">Cost</dt>
          <dd className="tabular-nums">{formatInr(data.cost)}</dd>
        </dl>
      );
  }
}

/**
 * Below the canvas, for the selected node of the last run: what it received and produced, its
 * logs, timing and usage, and buttons to run it again.
 */
export function Inspector({ onRerun }: { onRerun: (nodeId: string, downstream: boolean) => void }) {
  const nodeId = useEditor((s) => {
    const selected = s.nodes.filter((n) => n.selected);
    return selected.length === 1 && selected[0]!.type === "flow" ? selected[0]!.id : null;
  });
  const nodeType = useEditor((s) => {
    const node = s.nodes.find((n) => n.id === nodeId);
    return node?.type === "flow" ? getNodeType(node.data.nodeType) : undefined;
  });
  const runId = useRun((s) => s.runId);
  const simulated = useRun((s) => s.simulated);
  const status = useRun((s) => s.status);
  const busy = useRun((s) => isRunning(s) || s.replaying);
  const nodeStatus = useRun((s) => (nodeId ? s.nodes[nodeId]?.status : undefined));
  const [tab, setTab] = useState<Tab>("Output");
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [item, setItem] = useState(0);
  const open = Boolean(runId && !simulated && nodeId && nodeStatus && closedFor !== nodeId);

  const query = useQuery({
    queryKey: ["inspect", runId, nodeId, status, nodeStatus],
    queryFn: () => api.inspectNode(runId!, nodeId!),
    enabled: open,
  });
  const results = query.data?.results ?? [];
  const result = results[Math.min(item, results.length - 1)];

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <motion.section
            key="inspector"
            aria-label="Node inspector"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0, transition: { duration: 0.12 } }}
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
            className="absolute inset-x-3 bottom-3 z-20 flex h-72 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
          >
            <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
              <h3 className="text-sm font-medium">{nodeType?.label ?? "Node"}</h3>
              <div role="tablist" aria-label="Inspector sections" className="flex gap-1">
                {TABS.map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => setTab(t)}
                    className={`rounded-md px-2 py-1 text-xs ${
                      tab === t ? "bg-raised text-text" : "text-muted hover:text-text"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {results.length > 1 && (
                <label className="flex items-center gap-1 text-xs text-muted">
                  Item
                  <select
                    value={item}
                    onChange={(e) => setItem(Number(e.target.value))}
                    className="rounded border border-line bg-bg px-1 py-0.5 text-text"
                  >
                    {results.map((r, i) => (
                      <option key={i} value={i}>
                        {r.iteration ?? i}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <span className="ml-auto flex items-center gap-2">
                <button
                  disabled={busy}
                  onClick={() => onRerun(nodeId!, false)}
                  title="Run only this node again, reusing its inputs from this run"
                  className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs hover:bg-raised disabled:opacity-50"
                >
                  <RotateCcw size={12} aria-hidden /> Re-run this node
                </button>
                <button
                  disabled={busy}
                  onClick={() => onRerun(nodeId!, true)}
                  className="rounded-md border border-line px-2 py-1 text-xs hover:bg-raised disabled:opacity-50"
                >
                  …and what follows
                </button>
                <button
                  onClick={() => setClosedFor(nodeId)}
                  aria-label="Close the inspector"
                  className="rounded-md p-1 text-muted hover:bg-raised hover:text-text"
                >
                  <X size={15} aria-hidden />
                </button>
              </span>
            </header>
            <div role="tabpanel" className="nowheel min-h-0 flex-1 overflow-y-auto p-3">
              {query.isPending && <p className="text-sm text-muted">Loading…</p>}
              {query.isError && (
                <p className="text-sm text-danger">Could not load this node&apos;s results.</p>
              )}
              {query.data && <Body tab={tab} data={query.data} result={result} />}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
