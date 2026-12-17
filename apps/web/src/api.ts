export interface TraceSummary {
  id: string;
  name: string;
  status: "ok" | "error" | "unset";
  serviceName: string | null;
  agentName: string | null;
  conversationId: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  spanCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number | null;
  costComplete: boolean;
  errorMessage: string | null;
  demo: boolean;
  priceVersion: string | null;
}

export interface SpanPublic {
  id: string;
  parentSpanId: string | null;
  name: string;
  kind: "llm" | "tool" | "retrieval" | "agent" | "internal";
  operation: string | null;
  status: "ok" | "error" | "unset";
  provider: string | null;
  requestModel: string | null;
  responseModel: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  reasoningTokens: number | null;
  costMicroUsd: number | null;
  priceVersion: string | null;
  finishReasons: string[];
  toolName: string | null;
  agentName: string | null;
  errorMessage: string | null;
  attributes: Record<string, unknown>;
  input: unknown;
  output: unknown;
}

export interface Breakdown {
  byKind: {
    kind: string;
    count: number;
    inputTokens: number;
    outputTokens: number;
    costMicroUsd: number;
    durationMs: number;
  }[];
  byModel: {
    model: string;
    provider: string | null;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costMicroUsd: number;
    unpriced: boolean;
  }[];
}

export interface TraceDetail {
  trace: TraceSummary;
  spans: SpanPublic[];
  breakdown: Breakdown;
  suggest: Record<string, string>;
  dataSource: "database" | "embedded" | "synthetic";
}

export interface Meta {
  name: string;
  demoMode: boolean;
  deployedCommit: string;
  dataSource: "synthetic" | "project" | "database" | "embedded";
  replay: { provider: string; mock: boolean; label: string };
  priceTable: { version: string; note: string };
}

export interface DiffLine {
  type: "same" | "add" | "remove";
  text: string;
}

export interface DiffResponse {
  left: TraceSummary;
  right: TraceSummary;
  summary: {
    durationDeltaMs: number;
    inputTokenDelta: number;
    outputTokenDelta: number;
    costDeltaMicroUsd: number | null;
    statusChanged: boolean;
  };
  spans: {
    match: "same" | "changed" | "left-only" | "right-only";
    name: string;
    kind: string;
    inputDiff: { lines: DiffLine[]; truncated: boolean };
    outputDiff: { lines: DiffLine[]; truncated: boolean };
  }[];
}

export interface ReplayResult {
  provider: string;
  model: string;
  text: string;
  inputTokens: number;
  outputTokens: number;
  mock: boolean;
  note: string;
}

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

export function fetchMeta(): Promise<Meta> {
  return getJson("/api/meta");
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
