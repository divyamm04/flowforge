"use client";

import { getNodeType, inputPorts, type NodeType, type Port } from "@flowforge/shared";
import { Handle, NodeResizer, Position, useNodeConnections, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties } from "react";
import type { FlowCanvasNode, FlowNodeData } from "@/stores/document";
import { categoryColor, portColor } from "./appearance";
import { FALLBACK_ICON, ICONS } from "./icons";

/** Renders a port. `edge` is the side of the row the handle sits on. */
function PortRow({ port, edge }: { port: Port; edge: "left" | "right" }) {
  // Inputs (and a container's inner result) are targets; outputs are sources.
  const handleType = edge === "left" ? "target" : "source";
  const connected = useNodeConnections({ handleType, handleId: port.name }).length > 0;
  return (
    <div className={`relative flex h-7 items-center px-4 ${edge === "left" ? "" : "justify-end"}`}>
      <Handle
        id={port.name}
        type={handleType}
        position={edge === "left" ? Position.Left : Position.Right}
        className="port"
        title={`${port.label}: ${port.dataType}`}
        style={{ "--port-color": portColor(port.dataType) } as CSSProperties}
      >
        <span className="port-dot" data-connected={connected} />
      </Handle>
      <span className="truncate text-xs">
        {port.label}
        {handleType === "target" && port.required && (
          <span className="text-muted">
            <span aria-hidden>*</span>
            <span className="sr-only"> required</span>
          </span>
        )}
      </span>
    </div>
  );
}

function summary(data: FlowNodeData): string | null {
  const { model, url } = data.config;
  if (typeof model === "string" && model) return model;
  if (typeof url === "string" && url) return url;
  return null;
}

function Header({ nodeType, data }: { nodeType: NodeType; data: FlowNodeData }) {
  const Icon = ICONS[nodeType.icon] ?? FALLBACK_ICON;
  const color = categoryColor(nodeType.category);
  const detail = summary(data);
  return (
    <div className="flex items-center gap-3 border-b border-line px-3 py-2.5">
      <span
        className="grid size-8 shrink-0 place-items-center rounded-md"
        style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
      >
        <Icon size={17} aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{nodeType.label}</span>
        {detail && <span className="block truncate text-xs text-muted">{detail}</span>}
      </span>
    </div>
  );
}

function OuterPorts({ inputs, outputs }: { inputs: Port[]; outputs: Port[] }) {
  return (
    <div className="grid grid-cols-2 py-2">
      <div className="min-w-0">
        {inputs.map((p) => (
          <PortRow key={p.name} port={p} edge="left" />
        ))}
      </div>
      <div className="min-w-0">
        {outputs.map((p) => (
          <PortRow key={p.name} port={p} edge="right" />
        ))}
      </div>
    </div>
  );
}

function ContainerView({
  nodeType,
  data,
  inputs,
  selected,
}: {
  nodeType: NodeType;
  data: FlowNodeData;
  inputs: Port[];
  selected: boolean;
}) {
  const innerSource = nodeType.outputs.filter((p) => p.inner);
  const innerTarget = inputs.filter((p) => p.inner);
  return (
    <div
      className={`node-card flex h-full w-full flex-col rounded-lg border-2 border-dashed ${
        selected ? "border-accent" : "border-line"
      }`}
      style={{ background: "color-mix(in srgb, var(--surface) 55%, transparent)" }}
    >
      <NodeResizer isVisible={selected} minWidth={380} minHeight={240} color="var(--accent)" />
      <div className="rounded-t-md bg-surface">
        <Header nodeType={nodeType} data={data} />
        <OuterPorts
          inputs={inputs.filter((p) => !p.inner)}
          outputs={nodeType.outputs.filter((p) => !p.inner)}
        />
      </div>
      <div className="flex min-h-0 flex-1 justify-between">
        {/* Items leave from the inner left edge; each item's result comes back on the right. */}
        <div className="flex w-32 flex-col justify-center border-r border-dashed border-line">
          {innerSource.map((p) => (
            <PortRow key={p.name} port={p} edge="right" />
          ))}
        </div>
        <p className="self-end p-3 text-center text-xs text-muted">
          Drop nodes here to run them once per item
        </p>
        <div className="flex w-32 flex-col justify-center border-l border-dashed border-line">
          {innerTarget.map((p) => (
            <PortRow key={p.name} port={p} edge="left" />
          ))}
        </div>
      </div>
    </div>
  );
}

export const FlowNodeView = memo(function FlowNodeView({
  data,
  selected,
}: NodeProps<FlowCanvasNode>) {
  const nodeType = getNodeType(data.nodeType);
  if (!nodeType) {
    return (
      <div className="w-56 rounded-lg border border-danger bg-surface p-4 text-sm">
        Unknown node type: {data.nodeType}
      </div>
    );
  }
  const inputs = inputPorts(nodeType, data.config);
  if (nodeType.container)
    return <ContainerView nodeType={nodeType} data={data} inputs={inputs} selected={selected} />;
  return (
    <div
      className={`node-card w-60 rounded-lg border bg-surface ${
        selected ? "border-accent" : "border-line hover:border-muted"
      }`}
    >
      <Header nodeType={nodeType} data={data} />
      <OuterPorts inputs={inputs} outputs={nodeType.outputs} />
    </div>
  );
});
