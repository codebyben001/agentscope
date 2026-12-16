import { z } from "zod";
import { HttpError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { assertBoundedJson } from "./json.js";
import {
  kindFromOperation,
  type NormalizedSpan,
  type NormalizedTrace,
  type SpanKind,
} from "./model.js";
import { redact } from "./redact.js";

const scalar = z.union([
  z.string().max(LIMITS.maxAttributeString),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const spanSchema = z.strictObject({
  spanId: z.string().regex(/^[0-9a-fA-F]{16}$/),
  parentSpanId: z
    .string()
    .regex(/^[0-9a-fA-F]{16}$/)
    .nullable()
    .optional(),
  name: z.string().trim().min(1).max(LIMITS.maxNameLength),
  kind: z.enum(["llm", "tool", "retrieval", "agent", "internal"]),
  operation: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["ok", "error", "unset"]).optional(),
  provider: z.string().trim().min(1).max(64).optional(),
  requestModel: z.string().trim().min(1).max(128).optional(),
  responseModel: z.string().trim().min(1).max(128).optional(),
  startedAt: z.number().int(),
  endedAt: z.number().int(),
  inputTokens: z.number().int().nonnegative().max(LIMITS.maxTokens).optional(),
  outputTokens: z.number().int().nonnegative().max(LIMITS.maxTokens).optional(),
  cacheReadTokens: z.number().int().nonnegative().max(LIMITS.maxTokens).optional(),
  reasoningTokens: z.number().int().nonnegative().max(LIMITS.maxTokens).optional(),
  finishReasons: z.array(z.string().max(64)).max(8).optional(),
  toolName: z.string().trim().min(1).max(128).optional(),
  agentName: z.string().trim().min(1).max(128).optional(),
  errorMessage: z.string().max(LIMITS.maxErrorMessage).optional(),
  attributes: z.record(z.string().max(LIMITS.maxAttributeKey), scalar).optional(),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
});

const traceSchema = z.strictObject({
  traceId: z.string().regex(/^[0-9a-fA-F]{32}$/),
  name: z.string().trim().min(1).max(LIMITS.maxNameLength),
  serviceName: z.string().trim().min(1).max(128).optional(),
  agentName: z.string().trim().min(1).max(128).optional(),
  conversationId: z.string().trim().min(1).max(128).optional(),
  spans: z.array(spanSchema).min(1).max(LIMITS.maxSpansPerTrace),
});

const ingestSchema = z.strictObject({
  traces: z.array(traceSchema).min(1).max(LIMITS.maxTracesPerRequest),
});

export function parseNativeIngest(body: unknown, now: number): NormalizedTrace[] {
  const parsed = ingestSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, formatIssues(parsed.error));
  }
  return parsed.data.traces.map((trace) => normalizeTrace(trace, now));
}

function normalizeTrace(trace: z.infer<typeof traceSchema>, now: number): NormalizedTrace {
  const seen = new Set<string>();
  const spans: NormalizedSpan[] = trace.spans.map((span) => {
    const spanId = span.spanId.toLowerCase();
    if (seen.has(spanId)) throw new HttpError(400, "duplicate span id");
    seen.add(spanId);
    assertTime(span.startedAt, span.endedAt, now);
    if (span.input !== undefined) assertBoundedJson(span.input);
    if (span.output !== undefined) assertBoundedJson(span.output);
    const kind = span.kind as SpanKind;
    return {
      spanId,
      parentSpanId: span.parentSpanId ? span.parentSpanId.toLowerCase() : null,
      name: span.name,
      kind,
      operation: span.operation ?? defaultOperation(kind),
      status: span.status ?? "unset",
      provider: span.provider ?? null,
      requestModel: span.requestModel ?? null,
      responseModel: span.responseModel ?? null,
      startedAt: span.startedAt,
      endedAt: span.endedAt,
      inputTokens: span.inputTokens ?? null,
      outputTokens: span.outputTokens ?? null,
      cacheReadTokens: span.cacheReadTokens ?? null,
      reasoningTokens: span.reasoningTokens ?? null,
      finishReasons: span.finishReasons ?? [],
      toolName: span.toolName ?? null,
      agentName: span.agentName ?? null,
      errorMessage: span.errorMessage ?? null,
      attributes: (redact(span.attributes ?? {}) ?? {}) as Record<string, unknown>,
      input: span.input === undefined ? null : redact(span.input),
      output: span.output === undefined ? null : redact(span.output),
    };
  });
  for (const span of spans) {
    if (span.parentSpanId && span.parentSpanId === span.spanId) {
      throw new HttpError(400, "span cannot parent itself");
    }
  }
  return {
    traceId: trace.traceId.toLowerCase(),
    name: trace.name,
    serviceName: trace.serviceName ?? null,
    agentName: trace.agentName ?? null,
    conversationId: trace.conversationId ?? null,
    spans,
  };
}

function defaultOperation(kind: SpanKind): string | null {
  switch (kind) {
    case "llm":
      return "chat";
    case "tool":
      return "execute_tool";
    case "retrieval":
      return "retrieval";
    case "agent":
      return "invoke_agent";
    default:
      return null;
  }
}

export function assertTime(startedAt: number, endedAt: number, now: number): void {
  if (endedAt < startedAt) throw new HttpError(400, "span end is before start");
  if (startedAt < LIMITS.minTimestampMs || endedAt > now + LIMITS.maxFutureSkewMs) {
    throw new HttpError(400, "timestamp out of range");
  }
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
    .join("; ")
    .slice(0, 300);
}

export function operationOrKind(operation: string | null, kind: SpanKind): SpanKind {
  return kindFromOperation(operation, kind);
}
