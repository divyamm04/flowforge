import type { Category, DataType } from "@flowforge/shared";

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "input", label: "Input" },
  { id: "ai", label: "AI" },
  { id: "data", label: "Data" },
  { id: "logic", label: "Logic" },
  { id: "tool", label: "Tool" },
  { id: "output", label: "Output" },
];

export const categoryColor = (category: Category) => `var(--cat-${category})`;
export const portColor = (type: DataType) => `var(--port-${type.replace("[]", "")})`;
