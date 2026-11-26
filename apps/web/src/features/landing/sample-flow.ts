import type { Edge } from "@xyflow/react";
import type { FlowCanvasNode } from "@/stores/document";

const n = (
  id: string,
  nodeType: string,
  x: number,
  y: number,
  config: Record<string, unknown> = {},
): FlowCanvasNode => ({
  id,
  type: "flow",
  position: { x, y },
  data: { nodeType, config },
});

const e = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle,
  target,
  targetHandle,
});

/** The "Chat with PDF" template, laid out for the landing page preview. */
export const SAMPLE_NODES: FlowCanvasNode[] = [
  n("file", "file_upload", 0, 0),
  n("split", "text_splitter", 300, 0),
  n("embed", "embeddings", 600, 0, { model: "all-MiniLM-L6-v2" }),
  n("upsert", "vector_upsert", 900, 0),
  n("question", "text_input", 600, 230),
  n("search", "vector_search", 900, 200),
  n("llm", "llm", 1200, 120, { model: "llama-3.1-8b-instant", prompt: "{{context}} {{question}}" }),
  n("out", "text_output", 1500, 140),
];

export const SAMPLE_EDGES: Edge[] = [
  e("file", "text", "split", "text"),
  e("split", "documents", "embed", "documents"),
  e("split", "documents", "upsert", "documents"),
  e("embed", "embeddings", "upsert", "embeddings"),
  e("upsert", "collection", "search", "collection"),
  e("question", "text", "search", "query"),
  e("search", "context", "llm", "context"),
  e("question", "text", "llm", "question"),
  e("llm", "text", "out", "text"),
];
