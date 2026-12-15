"use client";

import { getNodeType } from "@flowforge/shared";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ViewportPortal,
  useReactFlow,
  type OnConnectEnd,
  type Viewport,
} from "@xyflow/react";
import { useCallback, useState, type DragEvent, type ReactNode } from "react";
import { useTheme } from "@/components/theme";
import { notify } from "@/components/toasts";
import { categoryColor } from "@/features/nodes/appearance";
import { FlowNodeView } from "@/features/nodes/flow-node";
import { FrameView } from "@/features/nodes/frame-node";
import { FlowEdge } from "@/features/run/flow-edge";
import { FpsMeter } from "@/features/run/fps-meter";
import { RunBar } from "@/features/run/run-bar";
import type { EditorNode } from "@/stores/document";
import { useEditor } from "@/stores/editor";
import { checkConnection, type ProposedConnection } from "./connections";
import { DRAG_MIME } from "./node-library";
import { playPortEffect } from "./port-effects";

const nodeTypes = { flow: FlowNodeView, frame: FrameView };
// Edges have no type of their own, so replacing "default" covers every edge.
const edgeTypes = { default: FlowEdge };

const isValidConnection = (c: ProposedConnection) => {
  const { nodes, edges } = useEditor.getState();
  return checkConnection(c, nodes, edges).ok;
};

const miniMapColor = (node: EditorNode) => {
  if (node.type === "frame") return "transparent";
  const type = getNodeType(node.data.nodeType);
  return type ? categoryColor(type.category) : "var(--muted)";
};

const explainRejection: OnConnectEnd = (_event, { isValid, fromHandle, toHandle }) => {
  if (isValid !== false || !fromHandle || !toHandle) return;
  const [source, target] =
    fromHandle.type === "source" ? [fromHandle, toHandle] : [toHandle, fromHandle];
  const { nodes, edges } = useEditor.getState();
  const check =
    fromHandle.type === toHandle.type
      ? ({ ok: false, reason: "Connect an output to an input" } as const)
      : checkConnection(
          {
            source: source.nodeId,
            sourceHandle: source.id,
            target: target.nodeId,
            targetHandle: target.id,
          },
          nodes,
          edges,
        );
  if (check.ok) return;
  playPortEffect("shake", toHandle.nodeId, toHandle.id, toHandle.type);
  notify(check.reason);
};

function reportDrop(removed: number) {
  if (removed > 0)
    notify(
      `Removed ${removed} connection${removed === 1 ? "" : "s"} that crossed a loop boundary. Undo to restore.`,
    );
}

export function Canvas({
  initialViewport,
  children,
}: {
  initialViewport: Viewport;
  /** Overlays inside the canvas area, such as the inspector. */
  children?: ReactNode;
}) {
  const { screenToFlowPosition } = useReactFlow();
  const theme = useTheme();
  const nodes = useEditor((s) => s.nodes);
  const edges = useEditor((s) => s.edges);
  const onNodesChange = useEditor((s) => s.onNodesChange);
  const onEdgesChange = useEditor((s) => s.onEdgesChange);
  const connect = useEditor((s) => s.connect);
  const [narrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);

  const onDrop = useCallback(
    (event: DragEvent) => {
      const type = event.dataTransfer.getData(DRAG_MIME);
      if (!type) return;
      event.preventDefault();
      const { addNode, dropNodes } = useEditor.getState();
      const id = addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      if (id) reportDrop(dropNodes([id]));
    },
    [screenToFlowPosition],
  );

  return (
    <div
      className="relative min-w-0 flex-1"
      onDrop={onDrop}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(c) => {
          if (connect(c)) playPortEffect("pop", c.target, c.targetHandle, "target");
        }}
        onConnectEnd={explainRejection}
        onNodeDragStop={(_event, _node, dragged) =>
          reportDrop(useEditor.getState().dropNodes(dragged.map((n) => n.id)))
        }
        isValidConnection={isValidConnection}
        defaultViewport={initialViewport}
        // A saved viewport is from a desktop screen; on a phone, show the whole flow instead.
        fitView={narrow}
        deleteKeyCode={null}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={["Control", "Meta"]}
        minZoom={0.1}
        maxZoom={2}
        colorMode={theme}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls />
        <MiniMap nodeColor={miniMapColor} pannable zoomable />
        {/* Inside the viewport's transform, so particles pan and zoom with the canvas. */}
        <ViewportPortal>
          <div className="particle-layer" aria-hidden />
        </ViewportPortal>
      </ReactFlow>
      <RunBar />
      <FpsMeter />
      {children}
      {nodes.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 px-4 text-center text-muted">
          Drag a node here, click one in the library, or press Ctrl+K.
        </p>
      )}
    </div>
  );
}
