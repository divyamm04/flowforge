"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plug, X } from "lucide-react";
import { forwardRef, useState } from "react";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { useShallow } from "zustand/react/shallow";
import { useEditor } from "@/stores/editor";

const INPUT_TYPES = new Set(["text_input", "manual_trigger"]);

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify("Copied");
  } catch {
    notify("Could not copy. Select the text and copy it instead.", "error");
  }
}

/** Run this flow from any program: per-flow API keys and a ready-made request. */
export const DeployDialog = forwardRef<HTMLDialogElement, { flowId: string; open: boolean }>(
  function DeployDialog({ flowId, open }, ref) {
    const client = useQueryClient();
    const [newKey, setNewKey] = useState<string | null>(null);
    // useShallow: the selector builds a new array, so compare its items, not its identity.
    const inputs = useEditor(
      useShallow((s) =>
        s.nodes.flatMap((n) =>
          n.type === "flow" && INPUT_TYPES.has(n.data.nodeType) ? [n.id] : [],
        ),
      ),
    );
    const keys = useQuery({
      queryKey: ["api-keys", flowId],
      queryFn: () => api.listApiKeys(flowId),
      enabled: open,
    });
    const refresh = () => client.invalidateQueries({ queryKey: ["api-keys", flowId] });
    const create = useMutation({
      mutationFn: () => api.createApiKey(flowId),
      onSuccess: (created) => {
        setNewKey(created.key);
        void refresh();
      },
      onError: (e) => notify(e instanceof ApiError ? e.message : "Could not create a key", "error"),
    });
    const revoke = useMutation({
      mutationFn: (keyId: string) => api.revokeApiKey(flowId, keyId),
      onSuccess: () => void refresh(),
    });
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    const body = JSON.stringify({
      inputs: Object.fromEntries(inputs.map((id) => [id, "your text"])),
    });
    const curl = [
      `curl -X POST ${origin}/api/v1/flows/${flowId}/run \\`,
      `  -H "Authorization: Bearer ${newKey ?? "YOUR_KEY"}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '${body}'`,
    ].join("\n");

    return (
      <dialog
        ref={ref}
        aria-labelledby="deploy-title"
        onClose={() => setNewKey(null)}
        className="m-auto w-[min(640px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-0 text-text shadow-2xl"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id="deploy-title" className="flex items-center gap-2 font-medium">
            <Plug size={16} aria-hidden /> Deploy as API
          </h2>
          <form method="dialog">
            <button aria-label="Close" className="rounded-md p-1 text-muted hover:text-text">
              <X size={18} aria-hidden />
            </button>
          </form>
        </div>
        <div className="space-y-4 p-5 text-sm">
          <p className="text-muted">
            Run this flow from any program. The request waits for the run and returns what reached
            each output node; add <code>?stream=true</code> to receive its live events instead. Each
            Text Input or Manual Trigger can be set by its node id.
          </p>
          {newKey && (
            <div role="status" className="rounded-md border border-accent p-3">
              <p className="mb-2 font-medium">Your new key. Copy it now: it is not shown again.</p>
              <div className="flex gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-bg px-2 py-1">{newKey}</code>
                <button
                  onClick={() => void copy(newKey)}
                  className="flex items-center gap-1 rounded-md border border-line px-2 text-xs hover:bg-raised"
                >
                  <Copy size={12} aria-hidden /> Copy
                </button>
              </div>
            </div>
          )}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium">Request</span>
              <button
                onClick={() => void copy(curl)}
                className="flex items-center gap-1 text-xs text-muted hover:text-text"
              >
                <Copy size={12} aria-hidden /> Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-md bg-bg p-3 font-mono text-xs">{curl}</pre>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium">Keys</span>
              <button
                onClick={() => create.mutate()}
                disabled={create.isPending}
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-on-accent disabled:opacity-60"
              >
                Create a key
              </button>
            </div>
            {keys.data?.length === 0 && <p className="text-muted">No keys yet.</p>}
            <ul className="divide-y divide-line">
              {keys.data?.map((k) => (
                <li key={k.id} className="flex items-center gap-3 py-2">
                  <code className="text-xs">{k.prefix}…</code>
                  <span className="flex-1 text-xs text-muted">
                    Created {new Date(k.createdAt).toLocaleDateString()}
                    {k.lastUsedAt
                      ? `, last used ${new Date(k.lastUsedAt).toLocaleString()}`
                      : ", never used"}
                  </span>
                  <button
                    onClick={() => revoke.mutate(k.id)}
                    className="text-xs text-muted hover:text-danger"
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </dialog>
    );
  },
);
