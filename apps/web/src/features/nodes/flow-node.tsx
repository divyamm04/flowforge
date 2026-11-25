"use client";

import { getNodeType, inputPorts, type Port } from "@flowforge/shared";
import { Handle, Position, useNodeConnections, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties } from "react";
import type { EditorNode } from "@/stores/document";
import { categoryColor, portColor } from "./appearance";
import { FALLBACK_ICON, ICONS } from "./icons";

function PortRow({ port, side }: { port: Port; side: "input" | "output" }) {
  const isInput = side === "input";
  const handleType = isInput ? "target" : "source";
  const connected = useNodeConnections({ handleType, handleId: port.name }).length > 0;
  return (
    <div className={`relative flex h-7 items-center px-4 ${isInput ? "" : "justify-end"}`}>
      <Handle
        id={port.name}
        type={handleType}
        position={isInput ? Position.Left : Position.Right}
        className="port"
        title={`${port.label}: ${port.dataType}`}
        style={{ "--port-color": portColor(port.dataType) } as CSSProperties}
      >
        <span className="port-dot" data-connected={connected} />
      </Handle>
      <span className="truncate text-xs">
        {port.label}
        {isInput && port.required && (
          <span className="text-muted">
            <span aria-hidden>*</span>
            <span className="sr-only"> required</span>
          </span>
        )}
      </span>
    </div>
  );
}

export const FlowNodeView = memo(function FlowNodeView({ data, selected }: NodeProps<EditorNode>) {
  const nodeType = getNodeType(data.nodeType);
  if (!nodeType) {
    return (
      <div className="w-56 rounded-lg border border-danger bg-surface p-4 text-sm">
        Unknown node type: {data.nodeType}
      </div>
    );
  }
  const Icon = ICONS[nodeType.icon] ?? FALLBACK_ICON;
  const color = categoryColor(nodeType.category);
  const inputs = inputPorts(nodeType, data.config);
  return (
    <div
      className={`node-card w-60 rounded-lg border bg-surface ${
        selected ? "border-accent" : "border-line hover:border-muted"
      }`}
    >
      <div className="flex items-center gap-3 border-b border-line px-3 py-2.5">
        <span
          className="grid size-8 shrink-0 place-items-center rounded-md"
          style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
        >
          <Icon size={17} aria-hidden />
        </span>
        <span className="truncate text-sm font-medium">{nodeType.label}</span>
      </div>
      <div className="grid grid-cols-2 py-2">
        <div className="min-w-0">
          {inputs.map((p) => (
            <PortRow key={p.name} port={p} side="input" />
          ))}
        </div>
        <div className="min-w-0">
          {nodeType.outputs.map((p) => (
            <PortRow key={p.name} port={p} side="output" />
          ))}
        </div>
      </div>
    </div>
  );
});
