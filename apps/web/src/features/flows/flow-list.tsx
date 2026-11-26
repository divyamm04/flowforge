"use client";

import type { FlowSummary } from "@flowforge/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme";
import { notify } from "@/components/toasts";
import { api } from "@/lib/api";

export function FlowList() {
  const router = useRouter();
  const client = useQueryClient();
  const flows = useQuery({ queryKey: ["flows"], queryFn: api.listFlows });
  const create = useMutation({
    mutationFn: () => api.createFlow({ name: "Untitled flow" }),
    onSuccess: (flow) => router.push(`/flows/${flow.id}`),
    onError: (e) => notify(`Could not create a flow. ${e.message}`, "error"),
  });
  const remove = useMutation({
    mutationFn: (flow: FlowSummary) => api.deleteFlow(flow.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ["flows"] }),
    onError: (e) => notify(`Could not delete the flow. ${e.message}`, "error"),
  });

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <nav aria-label="Main" className="mb-10 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <BrandMark size={22} className="text-accent" /> FlowForge
        </Link>
        <ThemeToggle className="rounded-md p-2 text-muted hover:bg-raised hover:text-text" />
      </nav>
      <header className="mb-8 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Your flows</h1>
        <button
          onClick={() => create.mutate()}
          disabled={create.isPending}
          className="flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-60"
        >
          <Plus size={16} aria-hidden /> New flow
        </button>
      </header>

      {flows.isPending && <p className="text-muted">Loading your flows…</p>}
      {flows.isError && (
        <div role="alert" className="rounded-md border border-danger p-4 text-sm">
          <p>Could not load flows. Check that the API is running on port 8000.</p>
          <button className="mt-3 underline" onClick={() => void flows.refetch()}>
            Try again
          </button>
        </div>
      )}
      {flows.data?.length === 0 && (
        <p className="text-muted">No flows yet. Create one to open the editor.</p>
      )}
      <ul className="divide-y divide-line">
        {flows.data?.map((flow) => (
          <li key={flow.id} className="flex items-center gap-4">
            <Link href={`/flows/${flow.id}`} className="min-w-0 flex-1 py-4 hover:text-accent">
              <span className="block truncate font-medium">{flow.name}</span>
              <span className="text-sm text-muted">
                Edited {new Date(flow.updatedAt).toLocaleString()}
              </span>
            </Link>
            <button
              aria-label={`Delete ${flow.name}`}
              className="rounded-md p-3 text-muted hover:text-danger"
              onClick={() => {
                if (window.confirm(`Delete "${flow.name}"? This cannot be undone.`))
                  remove.mutate(flow);
              }}
            >
              <Trash2 size={16} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
