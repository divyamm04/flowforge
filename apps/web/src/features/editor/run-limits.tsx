"use client";

import type { RunLimits, Spending } from "@flowforge/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { formatRupees } from "@/lib/money";
import { INPUT } from "./settings-panel";
import { useDismiss } from "./use-dismiss";

/** A number field's text as a limit: empty means the server's default. */
export function parseLimit(text: string, integer: boolean): number | null | "invalid" {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value)))
    return "invalid";
  return value;
}

function DailyMeter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const share = Math.min(1, used / limit);
  return (
    <div className="mt-2">
      <p className="text-xs text-muted">{label}</p>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised"
      >
        <div
          className={`h-full rounded-full ${share >= 0.9 ? "bg-danger" : "bg-accent"}`}
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

function SpendingSummary({ spending }: { spending: Spending }) {
  const { tokens, cost, runs, dailyTokenLimit, dailyCostLimit } = spending;
  return (
    <section aria-label="Spending" className="border-t border-line px-3 py-3">
      <p className="text-sm">
        Last 24 hours: {tokens.toLocaleString()} tokens · {formatRupees(cost)} ·{" "}
        {runs === 1 ? "1 run" : `${runs} runs`}
      </p>
      {dailyTokenLimit != null && (
        <DailyMeter
          used={tokens}
          limit={dailyTokenLimit}
          label={`${tokens.toLocaleString()} of ${dailyTokenLimit.toLocaleString()} tokens allowed a day`}
        />
      )}
      {dailyCostLimit != null && (
        <DailyMeter
          used={cost}
          limit={dailyCostLimit}
          label={`${formatRupees(cost)} of ${formatRupees(dailyCostLimit)} allowed a day`}
        />
      )}
      <p className="mt-2 text-xs text-muted">
        Groq, Gemini and local models are free here, so their cost shows ₹0; tokens still count.
        Runs count once they finish.
      </p>
    </section>
  );
}

function LimitsForm({ flowId, initial }: { flowId: string; initial: RunLimits }) {
  const queryClient = useQueryClient();
  const limits = useQuery({
    queryKey: ["limits", flowId],
    queryFn: () => api.getFlow(flowId).then((f) => f.limits),
    initialData: initial,
    staleTime: Infinity,
  });
  // Mounted only while the menu is open, so each opening shows the latest spending.
  const spending = useQuery({ queryKey: ["spending"], queryFn: api.getSpending, staleTime: 0 });
  const [tokens, setTokens] = useState(limits.data.maxTokens?.toString() ?? "");
  const [cost, setCost] = useState(limits.data.maxCost?.toString() ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const maxTokens = parseLimit(tokens, true);
    const maxCost = parseLimit(cost, false);
    if (maxTokens === "invalid") return setError("Tokens must be a whole number above 0.");
    if (maxCost === "invalid") return setError("Cost must be a number above 0.");
    setError("");
    setSaving(true);
    try {
      const saved = await api.setLimits(flowId, { maxTokens, maxCost });
      queryClient.setQueryData(["limits", flowId], saved);
      notify("Run limits saved", "info");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the API");
    } finally {
      setSaving(false);
    }
  };

  const defaults = spending.data;
  const tokenDefault =
    defaults?.runTokenLimit != null ? defaults.runTokenLimit.toLocaleString() : "no limit";
  const costDefault =
    defaults?.runCostLimit != null ? formatRupees(defaults.runCostLimit) : "no limit";

  return (
    <>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3 px-3 py-3">
        <p className="text-xs text-muted">
          A run that reaches a limit stops, and the nodes it had not started are skipped. Leave a
          field empty to use the default.
        </p>
        <div>
          <label htmlFor={`${id}-tokens`} className="text-sm font-medium">
            Most tokens per run
          </label>
          <input
            id={`${id}-tokens`}
            type="number"
            inputMode="numeric"
            min={1}
            step={1000}
            value={tokens}
            onChange={(e) => setTokens(e.target.value)}
            placeholder={`Default: ${tokenDefault}`}
            className={`mt-1 ${INPUT}`}
          />
        </div>
        <div>
          <label htmlFor={`${id}-cost`} className="text-sm font-medium">
            Most rupees per run
          </label>
          <input
            id={`${id}-cost`}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.5}
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            placeholder={`Default: ${costDefault}`}
            className={`mt-1 ${INPUT}`}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save limits"}
        </button>
      </form>
      {spending.data ? (
        <SpendingSummary spending={spending.data} />
      ) : (
        <p className="border-t border-line px-3 py-3 text-sm text-muted">
          {spending.isError ? "Could not load spending" : "Loading spending…"}
        </p>
      )}
    </>
  );
}

/** The flow's per-run spending limits, and what runs spent in the last day. */
export function RunLimitsMenu({
  flowId,
  initial,
  className,
}: {
  flowId: string;
  initial: RunLimits;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);

  return (
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Run limits"
        aria-expanded={open}
        title="Run limits and spending"
        className={className}
      >
        <Gauge size={17} aria-hidden />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Run limits"
          className="absolute top-full right-0 z-30 mt-2 w-80 rounded-lg border border-line bg-surface shadow-lg"
        >
          <LimitsForm flowId={flowId} initial={initial} />
        </div>
      )}
    </div>
  );
}
