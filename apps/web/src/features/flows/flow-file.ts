/** Export and import of flows as JSON files. */
import type { FlowDocument, FlowUpdate } from "@flowforge/shared";

export const FLOW_FORMAT = "flowforge/flow@1";

export interface FlowFile {
  format: typeof FLOW_FORMAT;
  exportedAt: string;
  flow: FlowDocument;
}

/** The file contents for a flow as the editor holds it. */
export function toFlowFile(update: FlowUpdate, now = new Date()): FlowFile {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { expectedVersion, checkpoint, ...flow } = update;
  return { format: FLOW_FORMAT, exportedAt: now.toISOString(), flow };
}

export function downloadFlow(file: FlowFile) {
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${file.flow.name.replace(/[^\w-]+/g, "-").toLowerCase() || "flow"}.flowforge.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * A flow from a file's text: an export from FlowForge, or a bare flow document. The server
 * validates it fully when it is created; this only checks it is the right kind of file.
 */
export function parseFlowFile(text: string): FlowDocument {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("That file is not JSON");
  }
  const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  const flow = record(value) && value.format === FLOW_FORMAT ? value.flow : value;
  if (!record(flow) || typeof flow.name !== "string" || !Array.isArray(flow.nodes))
    throw new Error("That file is not a FlowForge flow");
  return flow as unknown as FlowDocument;
}
