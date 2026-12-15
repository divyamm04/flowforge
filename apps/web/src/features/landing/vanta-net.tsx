"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useTheme } from "@/components/theme";
import { useInViewport, useReducedMotion, useTouchScreen } from "@/lib/use-reduced-motion";

const COLORS = {
  dark: { color: 0x9a5a36, backgroundColor: 0x121417 },
  light: { color: 0xc98a66, backgroundColor: 0xf4f5f7 },
};

/** Vanta's NET effect: points joined into a graph, behind the section about running graphs. */
export function VantaNet({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInViewport(ref);
  const reduced = useReducedMotion();
  const touch = useTouchScreen();
  const theme = useTheme();

  useEffect(() => {
    const el = ref.current;
    if (!el || !visible || reduced || touch) return;
    let effect: { destroy: () => void } | undefined;
    let cancelled = false;
    void import("vanta/dist/vanta.net.min").then(({ default: NET }) => {
      if (cancelled) return;
      try {
        effect = NET({
          el,
          THREE,
          ...COLORS[theme],
          points: 8,
          maxDistance: 20,
          spacing: 18,
          showDots: true,
          mouseControls: true,
          touchControls: false,
          gyroControls: false,
          scale: 1,
          scaleMobile: 1,
        });
      } catch {
        // No WebGL: the section keeps its plain background.
      }
    });
    return () => {
      cancelled = true;
      effect?.destroy();
    };
  }, [visible, reduced, touch, theme]);

  return <div ref={ref} aria-hidden className={className} />;
}
