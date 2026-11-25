"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { create } from "zustand";

interface Toast {
  id: number;
  message: string;
  tone: "info" | "error";
}

let nextId = 0;
const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

export function notify(message: string, tone: Toast["tone"] = "info") {
  const id = nextId++;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
  setTimeout(
    () => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    tone === "error" ? 6000 : 3000,
  );
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <MotionConfig reducedMotion="user">
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-4"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.p
              key={t.id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`rounded-md border bg-raised px-4 py-2 text-sm shadow-lg ${
                t.tone === "error" ? "border-danger text-danger" : "border-line"
              }`}
            >
              {t.message}
            </motion.p>
          ))}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
