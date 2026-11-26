"use client";

import { useReactFlow } from "@xyflow/react";
import { gsap } from "gsap";
import { useCallback } from "react";
import { notify } from "@/components/toasts";
import { useEditor, type LayoutTarget } from "@/stores/editor";
import { fromElkGraph, interpolate, toElkGraph } from "./layout";
import { layoutInWorker } from "./layout-client";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useAutoLayout() {
  const { fitView } = useReactFlow();
  return useCallback(async () => {
    const { nodes, edges } = useEditor.getState();
    if (nodes.length === 0) return;
    let targets: Map<string, LayoutTarget>;
    try {
      targets = fromElkGraph(await layoutInWorker(toElkGraph(nodes, edges)));
    } catch (e) {
      notify(`Auto-layout failed. ${e instanceof Error ? e.message : ""}`, "error");
      return;
    }
    const current = useEditor.getState().nodes;
    const start = new Map(
      current.map((n) => [
        n.id,
        {
          position: n.position,
          ...(n.width !== undefined ? { width: n.width } : {}),
          ...(n.height !== undefined ? { height: n.height } : {}),
        },
      ]),
    );
    const { beginLayout, applyLayout } = useEditor.getState();
    beginLayout();
    const finish = () =>
      void fitView({ padding: 0.15, duration: prefersReducedMotion() ? 0 : 450 });
    if (prefersReducedMotion()) {
      applyLayout(targets);
      finish();
      return;
    }
    // One store update per frame for 0.6s: the same cost as dragging the nodes there.
    const progress = { t: 0 };
    gsap.to(progress, {
      t: 1,
      duration: 0.6,
      ease: "power3.inOut",
      onUpdate: () => applyLayout(interpolate(start, targets, progress.t)),
      onComplete: finish,
    });
  }, [fitView]);
}
