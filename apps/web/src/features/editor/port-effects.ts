import type { HandleType } from "@xyflow/react";

const EFFECTS = {
  pop: [{ transform: "scale(1)" }, { transform: "scale(1.7)" }, { transform: "scale(1)" }],
  shake: [0, -4, 4, -3, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })),
};

/** Plays a one-off effect on a port dot through WAAPI, without rendering React. */
export function playPortEffect(
  effect: keyof typeof EFFECTS,
  nodeId: string,
  handleId: string | null | undefined,
  type: HandleType,
) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const handle = document.querySelector(
    `.react-flow__handle.${type}[data-nodeid="${CSS.escape(nodeId)}"][data-handleid="${CSS.escape(handleId ?? "")}"]`,
  );
  handle?.querySelector(".port-dot")?.animate(EFFECTS[effect], {
    duration: effect === "pop" ? 220 : 300,
    easing: "ease-out",
  });
}
