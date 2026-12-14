import type { FlowDocument, FlowEdge, FlowNode } from "@flowforge/shared";

const COLS = 10;
/** Columns of LLM nodes, so a preview also streams text in 20 places at once. */
const MODEL_COLUMNS = new Set([4, 7]);

/**
 * A flow of 100 nodes (by default) for checking that the canvas stays smooth during a run: 10 rows of 10 nodes,
 * each fed by its left neighbour and by the node diagonally above, so data fans out across the
 * grid. Preview it (no model calls) to see 160 edges carry particles.
 */
export function stressTestFlow(
  provider: { provider: string; model: string } | null,
  rows = 10,
): FlowDocument {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const id = (r: number, c: number) => `n${r}_${c}`;
  const node = (r: number, c: number, type: string, config: Record<string, unknown>): FlowNode => ({
    id: id(r, c),
    type,
    position: { x: c * 300, y: r * 260 },
    config,
    parentId: null,
    size: null,
    settings: null,
  });
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < COLS; c++) {
      if (c === 0) nodes.push(node(r, c, "text_input", { text: `Row ${r + 1}` }));
      else if (c === COLS - 1) nodes.push(node(r, c, "text_output", {}));
      else {
        const template = r === 0 ? "{{a}}" : "{{a}} {{b}}";
        nodes.push(
          MODEL_COLUMNS.has(c) && provider
            ? node(r, c, "llm", { ...provider, prompt: `Reply with one word about: ${template}` })
            : node(r, c, "template", { template }),
        );
      }
    }
  }
  const edge = (from: string, to: string, port: string): FlowEdge => ({
    id: `${from}-${to}-${port}`,
    source: from,
    sourcePort: "text",
    target: to,
    targetPort: port,
  });
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < COLS; c++) {
      edges.push(edge(id(r, c - 1), id(r, c), c === COLS - 1 ? "text" : "a"));
      if (r > 0 && c < COLS - 1) edges.push(edge(id(r - 1, c - 1), id(r, c), "b"));
    }
  }
  return {
    name: `Stress test: ${rows * COLS} nodes`,
    description: `Use Preview a run (Ctrl+K) to animate all ${rows * COLS} nodes without calling any model.`,
    nodes,
    edges,
    frames: [],
    viewport: { x: 0, y: 0, zoom: 0.4 },
  };
}
