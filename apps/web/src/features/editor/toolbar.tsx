"use client";

import { ArrowLeft, Save } from "lucide-react";
import Link from "next/link";
import { useEditor } from "@/stores/editor";

export function Toolbar({ saving, onSave }: { saving: boolean; onSave: () => void }) {
  const name = useEditor((s) => s.name);
  const rename = useEditor((s) => s.rename);
  const dirty = useEditor((s) => s.revision !== s.savedRevision);
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
      <Link
        href="/"
        aria-label="All flows"
        onNavigate={(e) => {
          if (dirty && !window.confirm("Leave without saving your changes?")) e.preventDefault();
        }}
        className="rounded-md p-2 text-muted hover:text-text"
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
      <span className="text-sm text-muted" aria-live="polite">
        {saving ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}
      </span>
      <button
        onClick={onSave}
        disabled={saving || !dirty || !name.trim()}
        title="Save (Ctrl+S)"
        className="flex items-center gap-2 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent disabled:bg-raised disabled:text-muted"
      >
        <Save size={15} aria-hidden /> Save
      </button>
    </header>
  );
}
