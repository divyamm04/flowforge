"use client";

import { animate } from "motion/react";
import { useEffect, useRef, useState } from "react";

export const formatInt = (n: number) => Math.round(n).toLocaleString("en-IN");
export const formatInr = (n: number) => `₹${n.toFixed(2)}`;

/**
 * A number that counts up to its new value. Motion writes the text straight into the DOM, so the
 * count runs at 60 fps without re-rendering React on every frame.
 */
export function AnimatedNumber({
  value,
  format,
  className = "",
}: {
  value: number;
  format: (n: number) => string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  // Rendered once; afterwards only the effect below writes the text.
  const [initial] = useState(() => format(value));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from === value || reduced) {
      shown.current = value;
      el.textContent = format(value);
      return;
    }
    const controls = animate(from, value, {
      duration: 0.45,
      ease: "easeOut",
      onUpdate: (v) => {
        shown.current = v;
        el.textContent = format(v);
      },
    });
    return () => controls.stop();
  }, [value, format]);

  return (
    <span ref={ref} className={`tabular-nums ${className}`}>
      {initial}
    </span>
  );
}
