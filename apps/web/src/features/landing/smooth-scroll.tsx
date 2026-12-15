"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { useEffect } from "react";
import { useReducedMotion, useTouchScreen } from "@/lib/use-reduced-motion";

gsap.registerPlugin(ScrollTrigger);

/** Lenis smooth scrolling, driven by GSAP's ticker so ScrollTrigger stays in sync. Landing only. */
export function SmoothScroll() {
  const reduced = useReducedMotion();
  const touch = useTouchScreen();
  useEffect(() => {
    if (reduced || touch) return;
    const lenis = new Lenis({ autoRaf: false, anchors: true });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, [reduced, touch]);
  return null;
}

/** Fades sections in as they scroll into view. Content stays visible without JavaScript. */
export function useScrollReveal(scope: React.RefObject<HTMLElement | null>, reduced: boolean) {
  useEffect(() => {
    const root = scope.current;
    if (!root || reduced) return;
    const ctx = gsap.context(() => {
      const items = gsap.utils.toArray<HTMLElement>("[data-reveal]");
      gsap.set(items, { opacity: 0, y: 28 });
      ScrollTrigger.batch(items, {
        start: "top 88%",
        once: true,
        onEnter: (batch) =>
          gsap.to(batch, { opacity: 1, y: 0, duration: 0.8, ease: "power3.out", stagger: 0.08 }),
      });
    }, root);
    return () => ctx.revert();
  }, [scope, reduced]);
}
