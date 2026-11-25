"use client";

import { getNodeType } from "@flowforge/shared";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type OnConnectEnd,
  type Viewport,
} from "@xyflow/react";
import { useCallback, type DragEvent } from "react";
import { notify } from "@/components/toasts";
import { categoryColor } from "@/features/nodes/appearance";
import { FlowNodeView } from "@/features/nodes/flow-node";
import type { EditorNode } from "@/stores/document";
import { useEditor } from "@/stores/editor";
import { checkConnection, type ProposedConnection } from "./connections";
import { DRAG_MIME } from "./node-library";
import { playPortEffect } from "./port-effects";

const nodeTypes = { flow: FlowNodeView };
const DELETE_KEYS = ["Backspace", "Delete"];

const isValidConnection = (c: ProposedConnection) => {
  const { nodes, edges } = useEditor.getState();
  return checkConnection(c, nodes, edges).ok;
};

const miniMapColor = (node: EditorNode) => {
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

export function Canvas({ initialViewport }: { initialViewport: Viewport }) {
  const { screenToFlowPosition } = useReactFlow();
  const nodes = useEditor((s) => s.nodes);
  const edges = useEditor((s) => s.edges);
  const onNodesChange = useEditor((s) => s.onNodesChange);
  const onEdgesChange = useEditor((s) => s.onEdgesChange);
  const connect = useEditor((s) => s.connect);
  const addNode = useEditor((s) => s.addNode);

  const onDrop = useCallback(
    (event: DragEvent) => {
      const type = event.dataTransfer.getData(DRAG_MIME);
      if (!type) return;
      event.preventDefault();
      addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [addNode, screenToFlowPosition],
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
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(c) => {
          if (connect(c)) playPortEffect("pop", c.target, c.targetHandle, "target");
        }}
        onConnectEnd={explainRejection}
        isValidConnection={isValidConnection}
        defaultViewport={initialViewport}
        deleteKeyCode={DELETE_KEYS}
        minZoom={0.1}
        maxZoom={2}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls />
        <MiniMap nodeColor={miniMapColor} pannable zoomable />
      </ReactFlow>
      {nodes.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-muted">
          Drag a node here, or click one in the library to add it.
        </p>
      )}
    </div>
  );
}
