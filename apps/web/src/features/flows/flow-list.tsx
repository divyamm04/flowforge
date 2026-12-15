"use client";

import type { FlowSummary, TemplateSummary } from "@flowforge/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, FileUp, LogIn, LogOut, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { BrandMark } from "@/components/brand-mark";
import { ServerWaking } from "@/components/server-wait";
import { ThemeToggle } from "@/components/theme";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { parseFlowFile } from "./flow-file";

const BUTTON =
  "flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm font-medium hover:bg-raised disabled:opacity-60";

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 60_000 });
}

function Account() {
  const me = useMe();
  if (!me.data || me.data.mode === "local") return null;
  if (!me.data.user)
    return (
      <a href="/api/auth/github/login" className={BUTTON}>
        <LogIn size={15} aria-hidden /> Sign in with GitHub
      </a>
    );
  return (
    <form method="post" action="/api/auth/sign-out" className="flex items-center gap-2">
      <span className="text-sm text-muted">{me.data.user.login}</span>
      <button className={BUTTON} aria-label="Sign out">
        <LogOut size={15} aria-hidden />
      </button>
    </form>
  );
}

function Templates({ onPick, busy }: { onPick: (t: TemplateSummary) => void; busy: boolean }) {
  const templates = useQuery({ queryKey: ["templates"], queryFn: api.listTemplates });
  if (!templates.data) return null;
  return (
    <section aria-labelledby="templates-title" className="mt-12">
      <h2 id="templates-title" className="mb-1 text-lg font-semibold">
        Start from a template
      </h2>
      <p className="mb-4 text-sm text-muted">Each one opens as a new flow you can change.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {templates.data.map((t) => (
          <li key={t.id}>
            <button
              onClick={() => onPick(t)}
              disabled={busy}
              className="h-full w-full rounded-lg border border-line p-4 text-left hover:border-accent disabled:opacity-60"
            >
              <span className="block font-medium">{t.name}</span>
              <span className="mt-1 block text-sm text-muted">{t.description}</span>
              <span className="mt-2 block text-xs text-muted">{t.nodeCount} nodes</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function FlowList() {
  const router = useRouter();
  const client = useQueryClient();
  const me = useMe();
  const flows = useQuery({ queryKey: ["flows"], queryFn: api.listFlows });
  const fileInput = useRef<HTMLInputElement>(null);
  const signedIn = Boolean(me.data?.user);
  const open = (flow: { id: string }) => router.push(`/flows/${flow.id}`);
  const failed = (what: string) => (e: Error) =>
    notify(`${what}. ${e instanceof ApiError ? e.message : ""}`.trim(), "error");

  const create = useMutation({
    mutationFn: () => api.createFlow({ name: "Untitled flow" }),
    onSuccess: open,
    onError: failed("Could not create a flow"),
  });
  const fromTemplate = useMutation({
    mutationFn: (t: TemplateSummary) => api.useTemplate(t.id),
    onSuccess: open,
    onError: failed("Could not create a flow from that template"),
  });
  const importFlow = useMutation({
    mutationFn: async (file: File) => api.createFlow(parseFlowFile(await file.text())),
    onSuccess: (flow) => {
      notify(`Imported "${flow.name}"`);
      open(flow);
    },
    onError: failed("Could not import that file"),
  });
  const remove = useMutation({
    mutationFn: (flow: FlowSummary) => api.deleteFlow(flow.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ["flows"] }),
    onError: failed("Could not delete the flow"),
  });

  const own = flows.data?.filter((f) => !f.example) ?? [];
  const examples = flows.data?.filter((f) => f.example) ?? [];

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <nav aria-label="Main" className="mb-10 flex items-center justify-between gap-3">
        <Link href="/" className="mr-auto flex items-center gap-2 font-semibold">
          <BrandMark size={24} className="text-accent" /> FlowForge
        </Link>
        <Account />
        <ThemeToggle className="rounded-md p-2 text-muted hover:bg-raised hover:text-text" />
      </nav>

      <ServerWaking waiting={me.isPending || flows.isPending} className="mb-8" />
      {(me.isError || flows.isError) && (
        <div role="alert" className="mb-8 rounded-md border border-danger p-4 text-sm">
          <p>Could not reach the server. If it was asleep, it may still be starting up.</p>
          <button
            className="mt-3 underline"
            onClick={() => {
              void me.refetch();
              void flows.refetch();
            }}
          >
            Try again
          </button>
        </div>
      )}

      {signedIn && (
        <>
          <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">Your flows</h1>
            <div className="flex gap-2">
              <button
                onClick={() => fileInput.current?.click()}
                disabled={importFlow.isPending}
                className={BUTTON}
              >
                <FileUp size={15} aria-hidden /> Import
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                aria-label="Flow file to import"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importFlow.mutate(file);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => create.mutate()}
                disabled={create.isPending}
                className="flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-60"
              >
                <Plus size={16} aria-hidden /> New flow
              </button>
            </div>
          </header>

          {flows.isSuccess && own.length === 0 && (
            <p className="rounded-lg border border-dashed border-line p-6 text-muted">
              No flows yet. Start from a template below, open an example, or create an empty flow.
            </p>
          )}
          <ul className="divide-y divide-line">
            {own.map((flow) => (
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
          <Templates onPick={(t) => fromTemplate.mutate(t)} busy={fromTemplate.isPending} />
        </>
      )}

      {me.data && !signedIn && (
        <header className="mb-8">
          <h1 className="text-2xl font-semibold">Try FlowForge</h1>
          <p className="mt-2 text-muted">
            Open an example and press Preview to watch it run, no account needed. Sign in with
            GitHub to build and run your own flows.
          </p>
        </header>
      )}

      {examples.length > 0 && (
        <section aria-labelledby="examples-title" className="mt-12">
          <h2 id="examples-title" className="mb-1 text-lg font-semibold">
            Examples
          </h2>
          <p className="mb-4 text-sm text-muted">
            Read-only. Open one to look around or preview it.
          </p>
          <ul className="divide-y divide-line">
            {examples.map((flow) => (
              <li key={flow.id}>
                <Link
                  href={`/flows/${flow.id}`}
                  className="flex items-center gap-3 py-3 hover:text-accent"
                >
                  <Eye size={16} className="text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {flow.name.replace(/^Example: /, "")}
                    </span>
                    <span className="block truncate text-sm text-muted">{flow.description}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
