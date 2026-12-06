import type {
  Flow,
  FlowDocument,
  FlowSummary,
  FlowUpdate,
  ProviderInfo,
  RunCreated,
} from "@flowforge/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const detail =
      body && typeof body === "object" && "detail" in body && typeof body.detail === "string"
        ? body.detail
        : `The server returned ${response.status}`;
    throw new ApiError(response.status, detail);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const api = {
  listFlows: () => request<FlowSummary[]>("/flows"),
  getFlow: (id: string) => request<Flow>(`/flows/${encodeURIComponent(id)}`),
  createFlow: (doc: Pick<FlowDocument, "name">) =>
    request<Flow>("/flows", { method: "POST", body: JSON.stringify(doc) }),
  saveFlow: (id: string, doc: FlowUpdate) =>
    request<Flow>(`/flows/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(doc) }),
  deleteFlow: (id: string) =>
    request<void>(`/flows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listProviders: () => request<ProviderInfo[]>("/providers"),
  startRun: (flowId: string) =>
    request<RunCreated>(`/flows/${encodeURIComponent(flowId)}/runs`, { method: "POST" }),
  cancelRun: (runId: string) =>
    request<void>(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" }),
};
