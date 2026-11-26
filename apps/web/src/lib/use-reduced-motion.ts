"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => true,
  );
}

/** Visible for long enough to be worth rendering. Effects pause when this is false. */
export function useInViewport(ref: React.RefObject<Element | null>, rootMargin = "200px") {
  return useSyncExternalStore(
    (onChange) => {
      const el = ref.current;
      if (!el) return () => {};
      const observer = new IntersectionObserver(
        ([entry]) => {
          el.toggleAttribute("data-in-view", entry?.isIntersecting ?? false);
          onChange();
        },
        { rootMargin },
      );
      observer.observe(el);
      return () => observer.disconnect();
    },
    () => ref.current?.hasAttribute("data-in-view") ?? false,
    () => false,
  );
}
