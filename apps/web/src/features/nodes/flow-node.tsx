"use client";

import { getNodeType, inputPorts, type NodeType, type Port } from "@flowforge/shared";
import { Handle, NodeResizer, Position, useNodeConnections, type NodeProps } from "@xyflow/react";
import {
  Check,
  CircleCheck,
  CircleMinus,
  CircleX,
  LoaderCircle,
  RotateCw,
  X,
  Zap,
} from "lucide-react";
import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { FlowCanvasNode, FlowNodeData } from "@/stores/document";
import { useFileInfo } from "@/features/editor/file-field";
import { AnimatedNumber, formatInr, formatInt } from "@/features/run/animated-number";
import { useRun, type NodeRun, type NodeRunStatus } from "@/stores/run";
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

function Header({
  nodeType,
  data,
  status,
}: {
  nodeType: NodeType;
  data: FlowNodeData;
  status: NodeRunStatus | undefined;
}) {
  const Icon = ICONS[nodeType.icon] ?? FALLBACK_ICON;
  const color = categoryColor(nodeType.category);
  const fileId = typeof data.config.fileId === "string" ? data.config.fileId : null;
  const file = useFileInfo(fileId);
  const detail = summary(data) ?? file.data?.name ?? null;
  const working = status === "running" || status === "retrying";
  return (
    <div className="flex items-center gap-3 border-b border-line px-3 py-2.5">
      <span
        className="relative grid size-8 shrink-0 place-items-center rounded-md"
        style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
      >
        <Icon size={17} aria-hidden />
        {working && (
          // A ring around the icon that spins while the node works.
          <svg className="spinner-ring" viewBox="0 0 40 40" aria-hidden>
            <circle cx="20" cy="20" r="18" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{nodeType.label}</span>
        {detail && <span className="block truncate text-xs text-muted">{detail}</span>}
      </span>
    </div>
  );
}

/** A small badge on the node's corner once it has finished. */
function RunBadge({ status }: { status: NodeRunStatus }) {
  if (status === "succeeded")
    return (
      <span className="run-badge bg-success" title="Done">
        <Check size={11} strokeWidth={3} aria-hidden />
      </span>
    );
  if (status === "failed")
    return (
      <span className="run-badge bg-danger" title="Failed">
        <X size={11} strokeWidth={3} aria-hidden />
      </span>
    );
  if (status === "cached")
    return (
      <span className="run-badge bg-accent" title="Reused a result instead of running">
        <Zap size={11} strokeWidth={3} aria-hidden />
      </span>
    );
  return null;
}

const RUN_LABELS: Record<NodeRunStatus, string> = {
  queued: "Waiting",
  running: "Running",
  retrying: "Retrying",
  succeeded: "Done",
  cached: "Cached",
  failed: "Failed",
  skipped: "Skipped",
  cancelled: "Stopped",
};

function RunIcon({ status }: { status: NodeRunStatus }) {
  const props = { size: 14, "aria-hidden": true } as const;
  // Static: the ring around the header icon already shows that the node is working.
  if (status === "running") return <LoaderCircle {...props} className="text-accent" />;
  if (status === "retrying") return <RotateCw {...props} className="text-accent" />;
  if (status === "succeeded") return <CircleCheck {...props} className="text-success" />;
  if (status === "cached") return <Zap {...props} className="text-accent" />;
  if (status === "failed") return <CircleX {...props} className="text-danger" />;
  return <CircleMinus {...props} className="text-muted" />;
}

/**
 * What the last run did at this node: its state, then the streamed text, result or error.
 *
 * The panel keeps one height for the whole run. If streamed text made the node grow, every token
 * batch would make React Flow re-measure the node and re-route its edges; on a 100-node flow that
 * was most of the run's JavaScript.
 */
function RunPanel({ run }: { run: NodeRun }) {
  const message = run.status === "failed" || run.status === "skipped" || run.status === "retrying";
  const streaming = run.status === "running" && run.text !== "";
  const textRef = useRef<HTMLDivElement>(null);
  // Follow the newest streamed text inside the box.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (el && streaming) el.scrollTop = el.scrollHeight;
  }, [run.text, streaming]);
  return (
    <div className="border-t border-line px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5">
        {/* Only the status is announced; announcing every streamed token would be noise. */}
        <p className="flex items-center gap-1.5 font-medium" aria-live="polite">
          <RunIcon status={run.status} />
          {RUN_LABELS[run.status]}
        </p>
        <span className="ml-auto flex gap-1 text-muted">
          {run.tokens > 0 ? (
            <>
              <AnimatedNumber value={run.tokens} format={formatInt} /> tok ·
              <AnimatedNumber value={run.cost} format={formatInr} />
            </>
          ) : (
            run.durationMs !== undefined &&
            run.status === "succeeded" && <>{(run.durationMs / 1000).toFixed(1)}s</>
          )}
        </span>
      </div>
      {/* nodrag and nowheel let the text be selected and scrolled instead of moving the canvas. */}
      <div
        ref={textRef}
        className="nodrag nowheel mt-1.5 h-16 cursor-text overflow-y-auto whitespace-pre-wrap select-text break-words"
      >
        {message && run.error ? (
          <span className={run.status === "skipped" ? "text-muted" : "text-danger"}>
            {run.error}
          </span>
        ) : (
          <span className="text-muted">
            {run.text}
            {streaming && <span className="stream-caret" aria-hidden />}
          </span>
        )}
      </div>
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
  run,
}: {
  nodeType: NodeType;
  data: FlowNodeData;
  inputs: Port[];
  selected: boolean;
  run: NodeRun | undefined;
}) {
  const innerSource = nodeType.outputs.filter((p) => p.inner);
  const innerTarget = inputs.filter((p) => p.inner);
  return (
    <div
      data-run={run?.status}
      className={`node-card flex h-full w-full flex-col rounded-lg border-2 border-dashed ${
        selected ? "border-accent" : "border-line"
      }`}
      style={{ background: "color-mix(in srgb, var(--surface) 55%, transparent)" }}
    >
      <NodeResizer isVisible={selected} minWidth={380} minHeight={240} color="var(--accent)" />
      {run && <RunBadge status={run.status} />}
      <div className="rounded-t-md bg-surface">
        <Header nodeType={nodeType} data={data} status={run?.status} />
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
  id,
  data,
  selected,
}: NodeProps<FlowCanvasNode>) {
  const run = useRun((s) => s.nodes[id]);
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
    return (
      <ContainerView
        nodeType={nodeType}
        data={data}
        inputs={inputs}
        selected={selected}
        run={run}
      />
    );
  return (
    <div
      data-run={run?.status}
      className={`node-card w-60 rounded-lg border bg-surface ${
        selected ? "border-accent" : "border-line hover:border-muted"
      }`}
    >
      {run && <RunBadge status={run.status} />}
      <Header nodeType={nodeType} data={data} status={run?.status} />
      <OuterPorts inputs={inputs} outputs={nodeType.outputs} />
      {run && <RunPanel run={run} />}
    </div>
  );
});
