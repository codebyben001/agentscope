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

export type ExhibitMode = "synthetic";

export function resolveExhibitMode(meta: Meta | null, failed: boolean): ExhibitMode {
  if (failed || meta == null || typeof meta.demoMode !== "boolean") return "synthetic";
  return "synthetic";
}

export function metadataIsSyntheticDemo(meta: Meta): boolean {
  return (
    meta.demoMode === true &&
    meta.dataSource === "synthetic" &&
    meta.replay.mock === true &&
    meta.replay.provider === "mock"
  );
}

export async function fetchMeta(): Promise<Meta> {
  const response = await fetch("/api/meta");
  if (!response.ok) throw new Error(await errorText(response));
  return (await response.json()) as Meta;
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `request failed (${response.status})`;
  } catch {
    return `request failed (${response.status})`;
  }
}
