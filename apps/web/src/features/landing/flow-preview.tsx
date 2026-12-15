"use client";

import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { useTheme } from "@/components/theme";
import { FlowNodeView } from "@/features/nodes/flow-node";
import { SAMPLE_EDGES, SAMPLE_NODES } from "./sample-flow";

const nodeTypes = { flow: FlowNodeView };

/** The real editor canvas, read-only, showing a template. Scrolling passes through to the page. */
export function FlowPreview() {
  const theme = useTheme();
  return (
    <ReactFlowProvider>
      <ReactFlow
        nodes={SAMPLE_NODES}
        edges={SAMPLE_EDGES}
        nodeTypes={nodeTypes}
        colorMode={theme}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        // Low enough for the whole flow to fit a phone-width card.
        minZoom={0.1}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        panOnDrag={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        proOptions={{ hideAttribution: true }}
        aria-label="Chat with PDF flow: a file is split, embedded and stored, then searched to answer a question with an LLM"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
      </ReactFlow>
    </ReactFlowProvider>
  );
}
