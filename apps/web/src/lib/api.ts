import type {
  ApiKey,
  ApiKeyCreated,
  FileInfo,
  Flow,
  FlowDocument,
  FlowSummary,
  FlowUpdate,
  FlowVersionSummary,
  Me,
  NodeInspection,
  ProviderInfo,
  RunCreated,
  RunEvent,
  RunLimits,
  RunSummary,
  Spending,
  TemplateSummary,
} from "@flowforge/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function errorDetail(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === "object" && "detail" in body && typeof body.detail === "string"
    ? body.detail
    : `The server returned ${response.status}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  if (!response.ok) throw new ApiError(response.status, await errorDetail(response));
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const api = {
  listFlows: () => request<FlowSummary[]>("/flows"),
  getFlow: (id: string) => request<Flow>(`/flows/${encodeURIComponent(id)}`),
  createFlow: (doc: Pick<FlowDocument, "name"> & Partial<FlowDocument>) =>
    request<Flow>("/flows", { method: "POST", body: JSON.stringify(doc) }),
  saveFlow: (id: string, doc: FlowUpdate) =>
    request<Flow>(`/flows/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(doc) }),
  deleteFlow: (id: string) =>
    request<void>(`/flows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listProviders: () => request<ProviderInfo[]>("/providers"),
  getFile: (id: string) => request<FileInfo>(`/files/${encodeURIComponent(id)}`),
  /** Sends the file as the request body; its name tells the API how to read it. */
  uploadFile: async (file: File): Promise<FileInfo> => {
    const response = await fetch(`/api/files?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
    if (!response.ok) throw new ApiError(response.status, await errorDetail(response));
    return (await response.json()) as FileInfo;
  },
  startRun: (flowId: string) =>
    request<RunCreated>(`/flows/${encodeURIComponent(flowId)}/runs`, { method: "POST" }),
  listRuns: (flowId: string) => request<RunSummary[]>(`/flows/${encodeURIComponent(flowId)}/runs`),
  setLimits: (flowId: string, limits: RunLimits) =>
    request<RunLimits>(`/flows/${encodeURIComponent(flowId)}/limits`, {
      method: "PUT",
      body: JSON.stringify(limits),
    }),
  getSpending: () => request<Spending>("/spending"),
  cancelRun: (runId: string) =>
    request<void>(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" }),
  eventLog: (runId: string) => request<RunEvent[]>(`/runs/${encodeURIComponent(runId)}/event-log`),
  inspectNode: (runId: string, nodeId: string) =>
    request<NodeInspection>(
      `/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}`,
    ),
  me: () => request<Me>("/auth/me"),
  listTemplates: () => request<TemplateSummary[]>("/templates"),
  useTemplate: (id: string) =>
    request<Flow>(`/templates/${encodeURIComponent(id)}`, { method: "POST" }),
  copyFlow: (id: string) =>
    request<Flow>(`/flows/${encodeURIComponent(id)}/copy`, { method: "POST" }),
  listVersions: (id: string) =>
    request<FlowVersionSummary[]>(`/flows/${encodeURIComponent(id)}/versions`),
  getVersion: (id: string, version: number) =>
    request<FlowDocument>(`/flows/${encodeURIComponent(id)}/versions/${version}`),
  listApiKeys: (flowId: string) =>
    request<ApiKey[]>(`/flows/${encodeURIComponent(flowId)}/api-keys`),
  createApiKey: (flowId: string) =>
    request<ApiKeyCreated>(`/flows/${encodeURIComponent(flowId)}/api-keys`, { method: "POST" }),
  revokeApiKey: (flowId: string, keyId: string) =>
    request<void>(`/flows/${encodeURIComponent(flowId)}/api-keys/${encodeURIComponent(keyId)}`, {
      method: "DELETE",
    }),
  rerun: (runId: string, nodeId: string, downstream: boolean) =>
    request<RunCreated>(`/runs/${encodeURIComponent(runId)}/rerun`, {
      method: "POST",
      body: JSON.stringify({ nodeId, downstream }),
    }),
};
