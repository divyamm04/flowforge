"use client";

import { X } from "lucide-react";
import { forwardRef } from "react";

export const SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["Ctrl", "Enter"], action: "Run the flow" },
  { keys: ["Ctrl", "K"], action: "Command palette" },
  { keys: ["Ctrl", "S"], action: "Save a checkpoint (changes also save automatically)" },
  { keys: ["Ctrl", "Z"], action: "Undo" },
  { keys: ["Ctrl", "Shift", "Z"], action: "Redo" },
  { keys: ["Ctrl", "C"], action: "Copy selection" },
  { keys: ["Ctrl", "X"], action: "Cut selection" },
  { keys: ["Ctrl", "V"], action: "Paste" },
  { keys: ["Ctrl", "D"], action: "Duplicate selection" },
  { keys: ["Ctrl", "A"], action: "Select everything" },
  { keys: ["Ctrl", "G"], action: "Group selection in a frame" },
  { keys: ["Ctrl", "Shift", "G"], action: "Remove the selected frame, keeping its nodes" },
  { keys: ["Shift", "L"], action: "Auto-layout" },
  { keys: ["Delete"], action: "Delete selection" },
  { keys: ["Shift", "Drag"], action: "Select an area" },
  { keys: ["?"], action: "Show these shortcuts" },
];

export const ShortcutsDialog = forwardRef<HTMLDialogElement>(function ShortcutsDialog(_, ref) {
  return (
    <dialog
      ref={ref}
      aria-labelledby="shortcuts-title"
      className="m-auto w-[min(520px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-0 text-text shadow-2xl"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 id="shortcuts-title" className="font-medium">
          Keyboard shortcuts
        </h2>
        <form method="dialog">
          <button aria-label="Close" className="rounded-md p-1 text-muted hover:text-text">
            <X size={18} aria-hidden />
          </button>
        </form>
      </div>
      <dl className="max-h-[60vh] divide-y divide-line overflow-y-auto px-5">
        {SHORTCUTS.map(({ keys, action }) => (
          <div key={action} className="flex items-center justify-between gap-4 py-2.5 text-sm">
            <dt>{action}</dt>
            <dd className="flex shrink-0 gap-1">
              {keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="px-5 py-3 text-xs text-muted">On a Mac, use Cmd instead of Ctrl.</p>
    </dialog>
  );
});
