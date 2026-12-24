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

export type ExhibitMode = "synthetic" | "project";

const DATA_SOURCES = new Set(["synthetic", "project", "database", "embedded"]);
const REPLAY_LABELS: Record<string, { mock: boolean; label: string }> = {
  mock: { mock: true, label: "Mock replay. Model step only; tools are not rerun." },
  openai: { mock: false, label: "Paid OpenAI replay. Model step only; tools are not rerun." },
  anthropic: { mock: false, label: "Paid Anthropic replay. Model step only; tools are not rerun." },
};

function trimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const next = value.trim();
  return next.length > 0 ? next : null;
}

export function parseMeta(value: unknown): Meta | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const meta = value as Record<string, unknown>;
  if (meta.name !== "agentscope") return null;
  if (typeof meta.demoMode !== "boolean") return null;
  const deployedCommit = trimmed(meta.deployedCommit);
  if (!deployedCommit) return null;
  if (typeof meta.dataSource !== "string" || !DATA_SOURCES.has(meta.dataSource)) return null;
  if (!meta.replay || typeof meta.replay !== "object" || Array.isArray(meta.replay)) return null;
  const replay = meta.replay as Record<string, unknown>;
  if (typeof replay.provider !== "string" || !(replay.provider in REPLAY_LABELS)) return null;
  const expected = REPLAY_LABELS[replay.provider];
  if (!expected || replay.mock !== expected.mock) return null;
  if (trimmed(replay.label) !== expected.label) return null;
  if (!meta.priceTable || typeof meta.priceTable !== "object" || Array.isArray(meta.priceTable)) {
    return null;
  }
  const priceTable = meta.priceTable as Record<string, unknown>;
  const version = trimmed(priceTable.version);
  const note = trimmed(priceTable.note);
  if (!version || !note) return null;
  return {
    name: "agentscope",
    demoMode: meta.demoMode,
    deployedCommit,
    dataSource: meta.dataSource as Meta["dataSource"],
    replay: { provider: replay.provider, mock: expected.mock, label: expected.label },
    priceTable: { version, note },
  };
}

export function resolveExhibitMode(
  meta: Meta | null,
  failed: boolean,
  privateBuild = false,
): ExhibitMode {
  if (!privateBuild) return "synthetic";
  const parsed = parseMeta(meta);
  if (failed || !parsed) return "synthetic";
  if (parsed.demoMode !== false || parsed.dataSource !== "project") return "synthetic";
  return "project";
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
  const parsed = parseMeta(await response.json());
  if (!parsed) throw new Error("invalid metadata");
  return parsed;
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `request failed (${response.status})`;
  } catch {
    return `request failed (${response.status})`;
  }
}
