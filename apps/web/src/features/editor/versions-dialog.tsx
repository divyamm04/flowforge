"use client";

import { useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { forwardRef } from "react";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { useEditor } from "@/stores/editor";

/** Checkpoints of this flow. Restoring one replaces the canvas, and undo brings it back. */
export const VersionsDialog = forwardRef<HTMLDialogElement, { flowId: string; open: boolean }>(
  function VersionsDialog({ flowId, open }, ref) {
    const versions = useQuery({
      queryKey: ["versions", flowId],
      queryFn: () => api.listVersions(flowId),
      enabled: open,
    });
    const restore = async (version: number) => {
      try {
        useEditor.getState().restore(await api.getVersion(flowId, version));
        notify(`Restored version ${version}. Undo (Ctrl+Z) to go back.`);
        (ref as React.RefObject<HTMLDialogElement | null>).current?.close();
      } catch (error) {
        notify(
          error instanceof ApiError ? error.message : "Could not restore that version",
          "error",
        );
      }
    };
    return (
      <dialog
        ref={ref}
        aria-labelledby="versions-title"
        className="m-auto w-[min(480px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-0 text-text shadow-2xl"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id="versions-title" className="flex items-center gap-2 font-medium">
            <History size={16} aria-hidden /> Version history
          </h2>
          <form method="dialog">
            <button aria-label="Close" className="rounded-md p-1 text-muted hover:text-text">
              <X size={18} aria-hidden />
            </button>
          </form>
        </div>
        <p className="px-5 pt-3 text-sm text-muted">
          Saved with Ctrl+S, plus one autosave every ten minutes. The newest 20 are kept.
        </p>
        <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto px-5 py-2">
          {versions.isPending && open && <li className="py-3 text-sm text-muted">Loading…</li>}
          {versions.data?.map((v, i) => (
            <li key={v.version} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="flex-1">
                Version {v.version}
                {i === 0 && <span className="text-muted"> · latest checkpoint</span>}
                <span className="block text-xs text-muted">
                  {new Date(v.createdAt).toLocaleString()}
                </span>
              </span>
              <button
                onClick={() => void restore(v.version)}
                className="rounded-md border border-line px-2 py-1 text-xs hover:bg-raised"
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      </dialog>
    );
  },
);
