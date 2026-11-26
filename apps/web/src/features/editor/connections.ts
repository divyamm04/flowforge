import { canConnect, getNodeType, inputPorts, type Port } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import { isFlowNode, type EditorNode, type FlowCanvasNode } from "@/stores/document";
import { indexNodes, scopeOf, type NodeIndex } from "./graph";

export interface ProposedConnection {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export type ConnectionCheck = { ok: true } | { ok: false; reason: string };

const reject = (reason: string): ConnectionCheck => ({ ok: false, reason });

function flowNode(index: NodeIndex, id: string): FlowCanvasNode | undefined {
  const node = index.get(id);
  return node && isFlowNode(node) ? node : undefined;
}

function findPort(node: FlowCanvasNode, side: "source" | "target", handle?: string | null) {
  const type = getNodeType(node.data.nodeType);
  if (!type) return undefined;
  const ports: Port[] = side === "source" ? type.outputs : inputPorts(type, node.data.config);
  return ports.find((p) => p.name === handle);
}

/** Which sub-graph an endpoint lives in. A container's inner ports belong to its own sub-graph. */
function endpointScope(node: FlowCanvasNode, port: Port, index: NodeIndex): string | null {
  return port.inner ? node.id : scopeOf(node, index);
}

/** Per-item edges inside a Loop. They never form a cycle with the outer graph. */
function isInnerEdge(edge: Edge, index: NodeIndex): boolean {
  const source = flowNode(index, edge.source);
  const target = flowNode(index, edge.target);
  return (
    (source !== undefined && findPort(source, "source", edge.sourceHandle)?.inner === true) ||
    (target !== undefined && findPort(target, "target", edge.targetHandle)?.inner === true)
  );
}

function reaches(from: string, to: string, edges: Edge[]): boolean {
  const next = new Map<string, string[]>();
  for (const e of edges) {
    const targets = next.get(e.source);
    if (targets) targets.push(e.target);
    else next.set(e.source, [e.target]);
  }
  const seen = new Set<string>();
  const stack = [from];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(next.get(id) ?? []));
  }
  return false;
}

export function checkConnection(
  c: ProposedConnection,
  nodes: EditorNode[],
  edges: Edge[],
): ConnectionCheck {
  const index = indexNodes(nodes);
  const source = flowNode(index, c.source);
  const target = flowNode(index, c.target);
  if (!source || !target) return reject("That node no longer exists");
  if (c.source === c.target) return reject("A node cannot connect to itself");

  const output = findPort(source, "source", c.sourceHandle);
  const input = findPort(target, "target", c.targetHandle);
  if (!output || !input) return reject("Connect an output to an input");
  if (!canConnect(output.dataType, input.dataType))
    return reject(`${input.label} does not accept ${output.dataType}, it needs ${input.dataType}`);
  if (endpointScope(source, output, index) !== endpointScope(target, input, index))
    return reject("Nodes inside a loop can only connect to that loop and to each other");

  const incoming = edges.filter((e) => e.target === c.target && e.targetHandle === c.targetHandle);
  if (incoming.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle))
    return reject("These ports are already connected");
  if (incoming.length > 0 && !input.multiple)
    return reject(`${input.label} already has a connection`);
  if (!output.inner && !input.inner) {
    const outer = edges.filter((e) => !isInnerEdge(e, index));
    if (reaches(c.target, c.source, outer)) return reject("That would create a cycle");
  }
  return { ok: true };
}

/** Edges that a move or a config change has made invalid: a port vanished or a loop boundary moved. */
export function invalidEdges(nodes: EditorNode[], edges: Edge[]): Edge[] {
  const index = indexNodes(nodes);
  return edges.filter((e) => {
    const source = flowNode(index, e.source);
    const target = flowNode(index, e.target);
    const output = source && findPort(source, "source", e.sourceHandle);
    const input = target && findPort(target, "target", e.targetHandle);
    if (!source || !target || !output || !input) return true;
    return endpointScope(source, output, index) !== endpointScope(target, input, index);
  });
}
