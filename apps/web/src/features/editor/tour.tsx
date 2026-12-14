"use client";

import { useEffect, useLayoutEffect, useState } from "react";

const KEY = "flowforge-tour-done";

interface Step {
  target: string;
  title: string;
  body: string;
}

export const STEPS: Step[] = [
  {
    target: '[aria-label="Node library"]',
    title: "Add nodes",
    body: "Drag a node onto the canvas, or click it. Search finds any node by name.",
  },
  {
    target: ".react-flow__pane",
    title: "Connect them",
    body: "Drag from an output port to an input port. Ports only accept data of the right type.",
  },
  {
    target: '[title="Run the flow (Ctrl+Enter)"]',
    title: "Run and watch",
    body: "Nodes light up as they work, data travels along the edges and model replies stream in.",
  },
  {
    target: '[aria-label="Command palette"]',
    title: "Everything else",
    body: "Ctrl+K finds every action: templates, auto-layout, versions, Deploy as API and more.",
  },
];

export function tourDone(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return true;
  }
}

function finish() {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    // Without storage the tour may show again next time; that is all.
  }
}

/** A short first-visit tour: one note at a time, pointing at the part of the editor it explains. */
export function Tour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  const current = STEPS[step];

  useLayoutEffect(() => {
    if (!open || !current) return;
    const place = () =>
      setBox(document.querySelector(current.target)?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, current]);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        finish();
        onClose();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose]);

  if (!open || !current) return null;
  const last = step === STEPS.length - 1;
  const width = 300;
  // Below the target when there is room, otherwise above; always inside the window.
  const top = box ? (box.bottom + 160 < window.innerHeight ? box.bottom + 10 : box.top - 170) : 120;
  const left = box
    ? Math.min(window.innerWidth - width - 16, Math.max(16, box.left + box.width / 2 - width / 2))
    : 16;
  const close = () => {
    finish();
    setStep(0);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      className="fixed z-50 rounded-xl border border-accent bg-surface p-4 shadow-2xl"
      style={{ top: Math.max(16, top), left, width }}
    >
      <p className="text-xs text-muted">
        {step + 1} of {STEPS.length}
      </p>
      <h2 id="tour-title" className="mt-1 font-medium">
        {current.title}
      </h2>
      <p className="mt-1 text-sm text-muted">{current.body}</p>
      <div className="mt-3 flex justify-between">
        <button onClick={close} className="text-sm text-muted hover:text-text">
          Skip
        </button>
        <button
          autoFocus
          onClick={() => (last ? close() : setStep(step + 1))}
          className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent"
        >
          {last ? "Done" : "Next"}
        </button>
      </div>
    </div>
  );
}
