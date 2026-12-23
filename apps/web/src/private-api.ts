import type { DiffResponse, ReplayResult, TraceDetail, TraceSummary } from "./api";

let apiKey = "";

export function setApiKey(value: string): void {
  apiKey = value.trim();
}

function authHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (apiKey) headers.set("authorization", `Bearer ${apiKey}`);
  return headers;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: authHeaders() });
  if (!response.ok) throw new Error(await errorText(response));
  return (await response.json()) as T;
}

export function fetchTraces(params: {
  q?: string;
  status?: string;
  model?: string;
}): Promise<{ traces: TraceSummary[]; dataSource: string }> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.model) query.set("model", params.model);
  const suffix = query.size ? `?${query}` : "";
  return getJson(`/api/traces${suffix}`);
}

export function fetchTrace(id: string): Promise<TraceDetail> {
  return getJson(`/api/traces/${id}`);
}

export function fetchDiff(left: string, right: string): Promise<DiffResponse> {
  return getJson(`/api/diff?left=${encodeURIComponent(left)}&right=${encodeURIComponent(right)}`);
}

export async function replay(input: {
  traceId: string;
  spanId: string;
  prompt: string;
}): Promise<ReplayResult> {
  const response = await fetch("/api/replay", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await errorText(response));
  return (await response.json()) as ReplayResult;
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `request failed (${response.status})`;
  } catch {
    return `request failed (${response.status})`;
  }
}
