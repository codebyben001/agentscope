export type SpanKind = "llm" | "tool" | "retrieval" | "agent" | "internal";
export type RunStatus = "ok" | "error" | "unset";

export interface NormalizedSpan {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: SpanKind;
  operation: string | null;
  status: RunStatus;
  provider: string | null;
  requestModel: string | null;
  responseModel: string | null;
  startedAt: number;
  endedAt: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  reasoningTokens: number | null;
  finishReasons: string[];
  toolName: string | null;
  agentName: string | null;
  errorMessage: string | null;
  attributes: Record<string, unknown>;
  input: unknown;
  output: unknown;
}

export interface NormalizedTrace {
  traceId: string;
  name: string;
  serviceName: string | null;
  agentName: string | null;
  conversationId: string | null;
  spans: NormalizedSpan[];
}

export interface TraceSummary {
  id: string;
  name: string;
  status: RunStatus;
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
  kind: SpanKind;
  operation: string | null;
  status: RunStatus;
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

export interface KindBreakdown {
  kind: SpanKind;
  count: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  durationMs: number;
}

export interface ModelBreakdown {
  model: string;
  provider: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  unpriced: boolean;
}

export interface Breakdown {
  byKind: KindBreakdown[];
  byModel: ModelBreakdown[];
}

export interface TraceDetail {
  trace: TraceSummary;
  spans: SpanPublic[];
  breakdown: Breakdown;
}

const LLM_OPS = new Set([
  "chat",
  "text_completion",
  "embeddings",
  "generate_content",
  "realtime_inference",
  "fetch_response",
]);

const AGENT_OPS = new Set([
  "invoke_agent",
  "create_agent",
  "invoke_workflow",
  "invoke_runner",
  "plan",
]);

export function kindFromOperation(
  operation: string | null,
  fallback: SpanKind = "internal",
): SpanKind {
  if (!operation) return fallback;
  if (LLM_OPS.has(operation)) return "llm";
  if (operation === "execute_tool") return "tool";
  if (operation === "retrieval") return "retrieval";
  if (AGENT_OPS.has(operation)) return "agent";
  return fallback;
}

export function breakdownOf(spans: SpanPublic[]): Breakdown {
  const kinds = new Map<SpanKind, KindBreakdown>();
  const models = new Map<string, ModelBreakdown>();
  for (const span of spans) {
    const kind = kinds.get(span.kind) ?? {
      kind: span.kind,
      count: 0,
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 0,
      durationMs: 0,
    };
    kind.count += 1;
    kind.inputTokens += span.inputTokens ?? 0;
    kind.outputTokens += span.outputTokens ?? 0;
    kind.costMicroUsd += span.costMicroUsd ?? 0;
    kind.durationMs += span.durationMs;
    kinds.set(span.kind, kind);

    if (span.kind !== "llm" && !span.requestModel) continue;
    const model = span.requestModel ?? span.responseModel;
    if (!model) continue;
    const row = models.get(model) ?? {
      model,
      provider: span.provider,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 0,
      unpriced: false,
    };
    row.calls += 1;
    row.inputTokens += span.inputTokens ?? 0;
    row.outputTokens += span.outputTokens ?? 0;
    if (
      span.costMicroUsd === null &&
      ((span.inputTokens ?? 0) > 0 || (span.outputTokens ?? 0) > 0)
    ) {
      row.unpriced = true;
    } else {
      row.costMicroUsd += span.costMicroUsd ?? 0;
    }
    models.set(model, row);
  }
  return {
    byKind: [...kinds.values()],
    byModel: [...models.values()],
  };
}
