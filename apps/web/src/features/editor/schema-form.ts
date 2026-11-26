/** Turns a node's config JSON Schema (from Pydantic) into form field descriptions. */

interface JsonSchema {
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minItems?: number;
  items?: JsonSchema;
  additionalProperties?: JsonSchema | boolean;
  anyOf?: JsonSchema[];
  "x-widget"?: string;
}

interface Base {
  key: string;
  label: string;
  description?: string;
}

type SimpleKind = "text" | "textarea" | "json" | "file" | "boolean" | "keyvalue";

export type FieldSpec =
  | { [K in SimpleKind]: Base & { kind: K } }[SimpleKind]
  | (Base & { kind: "number"; integer: boolean; min?: number; max?: number })
  | (Base & { kind: "select"; options: string[] })
  | (Base & { kind: "tags"; minItems: number });

export function describeField(key: string, schema: JsonSchema): FieldSpec {
  const base: Base = { key, label: schema.title ?? key };
  if (schema.description) base.description = schema.description;
  const widget = schema["x-widget"];
  if (widget === "textarea" || widget === "json" || widget === "file")
    return { ...base, kind: widget };
  const plain = schema.anyOf?.find((s) => s.type !== "null") ?? schema;
  if (plain.enum) return { ...base, kind: "select", options: plain.enum.map(String) };
  switch (plain.type) {
    case "string":
      return { ...base, kind: "text" };
    case "boolean":
      return { ...base, kind: "boolean" };
    case "integer":
    case "number": {
      const min = plain.minimum ?? plain.exclusiveMinimum;
      return {
        ...base,
        kind: "number",
        integer: plain.type === "integer",
        ...(min !== undefined ? { min } : {}),
        ...(plain.maximum !== undefined ? { max: plain.maximum } : {}),
      };
    }
    case "array":
      if (plain.items?.type === "string")
        return { ...base, kind: "tags", minItems: plain.minItems ?? 0 };
      break;
    case "object":
      if (
        typeof plain.additionalProperties === "object" &&
        plain.additionalProperties.type === "string"
      )
        return { ...base, kind: "keyvalue" };
      break;
  }
  return { ...base, kind: "json" };
}

export function describeFields(configSchema: Record<string, unknown>): FieldSpec[] {
  const properties = (configSchema.properties ?? {}) as Record<string, JsonSchema>;
  return Object.entries(properties).map(([key, schema]) => describeField(key, schema));
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseNumber(
  text: string,
  spec: Extract<FieldSpec, { kind: "number" }>,
): Parsed<number> {
  if (text.trim() === "") return { ok: false, error: "Enter a number" };
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, error: "Enter a number" };
  if (spec.integer && !Number.isInteger(value)) return { ok: false, error: "Enter a whole number" };
  if (spec.min !== undefined && value < spec.min)
    return { ok: false, error: `Must be at least ${spec.min}` };
  if (spec.max !== undefined && value > spec.max)
    return { ok: false, error: `Must be at most ${spec.max}` };
  return { ok: true, value };
}

export function parseJson(text: string): Parsed<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
}
