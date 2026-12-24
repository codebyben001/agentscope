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

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { headers: authHeaders(), signal });
  if (!response.ok) throw new Error(await errorText(response, signal));
  return (await response.json()) as T;
}

export function fetchTraces(
  params: {
    q?: string;
    status?: string;
    model?: string;
    cursor?: string;
  },
  signal?: AbortSignal,
): Promise<{ traces: TraceSummary[]; nextCursor: string | null; dataSource: string }> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.model) query.set("model", params.model);
  if (params.cursor) query.set("cursor", params.cursor);
  const suffix = query.size ? `?${query}` : "";
  return getJson(`/api/traces${suffix}`, signal);
}

export function fetchTrace(id: string, signal?: AbortSignal): Promise<TraceDetail> {
  return getJson(`/api/traces/${id}`, signal);
}

export function fetchDiff(
  left: string,
  right: string,
  signal?: AbortSignal,
): Promise<DiffResponse> {
  return getJson(
    `/api/diff?left=${encodeURIComponent(left)}&right=${encodeURIComponent(right)}`,
    signal,
  );
}

export async function replay(
  input: {
    traceId: string;
    spanId: string;
    prompt: string;
  },
  signal?: AbortSignal,
): Promise<ReplayResult> {
  const response = await fetch("/api/replay", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw new Error(await errorText(response, signal));
  return (await response.json()) as ReplayResult;
}

async function errorText(response: Response, signal?: AbortSignal): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `request failed (${response.status})`;
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    return `request failed (${response.status})`;
  }
}
