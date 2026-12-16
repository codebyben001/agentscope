import { estimateCost } from "./cost.js";
import { PRICE_TABLE_VERSION } from "./limits.js";
import type {
  NormalizedSpan,
  NormalizedTrace,
  RunStatus,
  SpanPublic,
  TraceSummary,
} from "./model.js";

export interface PreparedSpan extends SpanPublic {
  inputInline: string | null;
  outputInline: string | null;
  inputExternal: string | null;
  outputExternal: string | null;
}

export interface PreparedTrace {
  summary: Omit<TraceSummary, "id" | "demo"> & { id: string };
  spans: PreparedSpan[];
}

const INLINE_LIMIT = 4_096;

export function prepareTrace(trace: NormalizedTrace): PreparedTrace {
  const spans = trace.spans.map((span) => prepareSpan(span));
  const startedAt = Math.min(...spans.map((span) => span.startedAt));
  const endedAt = Math.max(...spans.map((span) => span.endedAt));
  const status = aggregateStatus(spans);
  const errorMessage =
    spans.find((span) => span.status === "error" && span.errorMessage)?.errorMessage ?? null;
  const inputTokens = spans.reduce((sum, span) => sum + (span.inputTokens ?? 0), 0);
  const outputTokens = spans.reduce((sum, span) => sum + (span.outputTokens ?? 0), 0);
  const priced = spans.filter((span) => span.costMicroUsd !== null);
  const unpricedLlm = spans.some(
    (span) =>
      span.kind === "llm" &&
      span.costMicroUsd === null &&
      ((span.inputTokens ?? 0) > 0 || (span.outputTokens ?? 0) > 0),
  );
  const costMicroUsd =
    priced.length === 0 && unpricedLlm
      ? null
      : priced.reduce((sum, span) => sum + (span.costMicroUsd ?? 0), 0);
  return {
    summary: {
      id: trace.traceId,
      name: trace.name,
      status,
      serviceName: trace.serviceName,
      agentName: trace.agentName ?? spans.find((span) => span.agentName)?.agentName ?? null,
      conversationId: trace.conversationId,
      startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt - startedAt),
      spanCount: spans.length,
      inputTokens,
      outputTokens,
      costMicroUsd,
      costComplete: !unpricedLlm,
      errorMessage,
      priceVersion: priced[0]?.priceVersion ?? (spans.length > 0 ? PRICE_TABLE_VERSION : null),
    },
    spans,
  };
}

function prepareSpan(span: NormalizedSpan): PreparedSpan {
  const cost = estimateCost({
    model: span.responseModel ?? span.requestModel,
    inputTokens: span.inputTokens,
    outputTokens: span.outputTokens,
    cacheReadTokens: span.cacheReadTokens,
  });
  const hasTokens = (span.inputTokens ?? 0) > 0 || (span.outputTokens ?? 0) > 0;
  const shouldPrice = span.kind === "llm" || hasTokens;
  const costMicroUsd = shouldPrice && cost.priced ? cost.microUsd : null;
  const priceVersion = shouldPrice && cost.priced ? cost.priceVersion : null;
  const inputSplit = splitPayload(span.input);
  const outputSplit = splitPayload(span.output);
  return {
    id: span.spanId,
    parentSpanId: span.parentSpanId,
    name: span.name,
    kind: span.kind,
    operation: span.operation,
    status: span.status,
    provider: span.provider,
    requestModel: span.requestModel,
    responseModel: span.responseModel,
    startedAt: span.startedAt,
    endedAt: span.endedAt,
    durationMs: Math.max(0, span.endedAt - span.startedAt),
    inputTokens: span.inputTokens,
    outputTokens: span.outputTokens,
    cacheReadTokens: span.cacheReadTokens,
    reasoningTokens: span.reasoningTokens,
    costMicroUsd,
    priceVersion,
    finishReasons: span.finishReasons,
    toolName: span.toolName,
    agentName: span.agentName,
    errorMessage: span.errorMessage,
    attributes: span.attributes,
    input: span.input,
    output: span.output,
    inputInline: inputSplit.inline,
    outputInline: outputSplit.inline,
    inputExternal: inputSplit.external,
    outputExternal: outputSplit.external,
  };
}

function splitPayload(value: unknown): { inline: string | null; external: string | null } {
  if (value === null || value === undefined) return { inline: null, external: null };
  const text = JSON.stringify(value);
  if (text.length <= INLINE_LIMIT) return { inline: text, external: null };
  return { inline: null, external: text };
}

function aggregateStatus(spans: PreparedSpan[]): RunStatus {
  if (spans.some((span) => span.status === "error")) return "error";
  if (spans.some((span) => span.status === "ok")) return "ok";
  return "unset";
}

export function escapeLike(input: string): string {
  return `%${input.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function encodeCursor(startedAt: number, id: string): string {
  return btoa(`${startedAt}:${id}`).replace(/=+$/g, "");
}

export function decodeCursor(cursor: string): { startedAt: number; id: string } | null {
  if (!/^[A-Za-z0-9+/]+$/.test(cursor) || cursor.length > 80) return null;
  try {
    const padded = cursor + "=".repeat((4 - (cursor.length % 4)) % 4);
    const decoded = atob(padded);
    const match = /^(\d{13}):([0-9a-f]{32})$/.exec(decoded);
    if (!match || !match[1] || !match[2]) return null;
    return { startedAt: Number(match[1]), id: match[2] };
  } catch {
    return null;
  }
}
