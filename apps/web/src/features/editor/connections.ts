import { canConnect, getNodeType, inputPorts } from "@flowforge/shared";
import type { Edge } from "@xyflow/react";
import type { EditorNode } from "@/stores/document";

export interface ProposedConnection {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export type ConnectionCheck = { ok: true } | { ok: false; reason: string };

const reject = (reason: string): ConnectionCheck => ({ ok: false, reason });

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
  const source = nodes.find((n) => n.id === c.source);
  const target = nodes.find((n) => n.id === c.target);
  const sourceType = source && getNodeType(source.data.nodeType);
  const targetType = target && getNodeType(target.data.nodeType);
  if (!sourceType || !targetType) return reject("That node no longer exists");
  if (c.source === c.target) return reject("A node cannot connect to itself");

  const output = sourceType.outputs.find((p) => p.name === c.sourceHandle);
  const input = inputPorts(targetType, target.data.config).find((p) => p.name === c.targetHandle);
  if (!output || !input) return reject("Connect an output to an input");
  if (!canConnect(output.dataType, input.dataType))
    return reject(`${input.label} does not accept ${output.dataType}, it needs ${input.dataType}`);

  const incoming = edges.filter((e) => e.target === c.target && e.targetHandle === c.targetHandle);
  if (incoming.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle))
    return reject("These ports are already connected");
  if (incoming.length > 0 && !input.multiple)
    return reject(`${input.label} already has a connection`);
  if (reaches(c.target, c.source, edges)) return reject("That would create a cycle");
  return { ok: true };
}
