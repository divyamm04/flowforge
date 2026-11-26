import type { NodeType, Port } from "./generated/wire";
import catalogJson from "./generated/catalog.json";

export type * from "./generated/wire";

export type DataType = Port["dataType"];
export type Category = NodeType["category"];

interface Catalog {
  accepts: Record<DataType, DataType[]>;
  variablePattern: string;
  nodeTypes: NodeType[];
}

// JSON imports widen string literals, so the generated shape is asserted once here.
export const catalog = catalogJson as unknown as Catalog;

const byType = new Map(catalog.nodeTypes.map((n) => [n.type, n]));

export function getNodeType(type: string): NodeType | undefined {
  return byType.get(type);
}

export function canConnect(source: DataType, target: DataType): boolean {
  return catalog.accepts[target].includes(source);
}

/** Mirrors `input_ports` in apps/api/flowforge/nodes/base.py. */
export function inputPorts(nodeType: NodeType, config: Record<string, unknown>): Port[] {
  const key = nodeType.dynamicInputsFrom;
  const template = key ? config[key] : undefined;
  if (typeof template !== "string") return nodeType.inputs;
  const names = new Set(
    [...template.matchAll(new RegExp(catalog.variablePattern, "g"))].map((m) => m[1]!),
  );
  for (const p of nodeType.inputs) names.delete(p.name);
  const dynamic = [...names].map(
    (name): Port => ({
      name,
      label: name,
      dataType: "any",
      required: true,
      multiple: false,
      inner: false,
    }),
  );
  return [...nodeType.inputs, ...dynamic];
}
