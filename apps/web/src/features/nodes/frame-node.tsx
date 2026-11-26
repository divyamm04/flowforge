"use client";

import { NodeResizer, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import type { FrameNode } from "@/stores/document";
import { useEditor } from "@/stores/editor";

export const FrameView = memo(function FrameView({ id, data, selected }: NodeProps<FrameNode>) {
  const setLabel = useEditor((s) => s.setFrameLabel);
  return (
    <div
      className={`h-full w-full rounded-xl border border-dashed ${
        selected ? "border-accent" : "border-line"
      }`}
      style={{ background: "color-mix(in srgb, var(--muted) 6%, transparent)" }}
    >
      <NodeResizer isVisible={selected} minWidth={200} minHeight={120} color="var(--accent)" />
      <input
        aria-label="Group name"
        value={data.label}
        maxLength={120}
        onChange={(e) => setLabel(id, e.target.value)}
        className="nodrag m-2 w-[calc(100%-16px)] rounded-md bg-transparent px-2 py-1 text-sm font-medium text-muted hover:bg-raised focus:bg-raised focus:text-text"
      />
    </div>
  );
});
