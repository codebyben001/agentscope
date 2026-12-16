import { HttpError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { normalizeHexId } from "./ids.js";
import { assertBoundedJson } from "./json.js";
import { assertTime } from "./native.js";
import {
  kindFromOperation,
  type NormalizedSpan,
  type NormalizedTrace,
  type RunStatus,
  type SpanKind,
} from "./model.js";
import { redact } from "./redact.js";

const CONTENT_ATTRIBUTE_KEYS = new Set([
  "gen_ai.input.messages",
  "gen_ai.output.messages",
  "gen_ai.system_instructions",
  "gen_ai.tool.call.arguments",
  "gen_ai.tool.call.result",
  "gen_ai.tool.definitions",
  "gen_ai.retrieval.documents",
  "gen_ai.retrieval.query.text",
]);

export interface OtlpIngestResult {
  traces: NormalizedTrace[];
  rejectedSpans: number;
}

export function parseOtlpJson(body: unknown, now: number): OtlpIngestResult {
  if (!body || typeof body !== "object") throw new HttpError(400, "invalid otlp payload");
  const resourceSpans = arrayField(body, "resourceSpans");
  if (resourceSpans.length > LIMITS.maxTracesPerRequest * 4) {
    throw new HttpError(400, "too many resource spans");
  }
  const grouped = new Map<string, { resource: Record<string, unknown>; spans: NormalizedSpan[] }>();
  let rejectedSpans = 0;
  let accepted = 0;
  for (const resourceSpan of resourceSpans) {
    if (!resourceSpan || typeof resourceSpan !== "object") {
      rejectedSpans += 1;
      continue;
    }
    const resource = readAttributes(objectField(resourceSpan, "resource")?.attributes);
    const scopeSpans = arrayField(resourceSpan, "scopeSpans");
    const legacy = arrayField(resourceSpan, "instrumentationLibrarySpans");
    for (const scope of [...scopeSpans, ...legacy]) {
      if (!scope || typeof scope !== "object") continue;
      for (const raw of arrayField(scope, "spans")) {
        if (accepted >= LIMITS.maxTracesPerRequest * LIMITS.maxSpansPerTrace) {
          rejectedSpans += 1;
          continue;
        }
        const span = convertSpan(raw, now);
        if (!span) {
          rejectedSpans += 1;
          continue;
        }
        accepted += 1;
        const bucket = grouped.get(span.traceId) ?? { resource, spans: [] };
        bucket.spans.push(span.span);
        grouped.set(span.traceId, bucket);
      }
    }
  }
  if (grouped.size === 0) throw new HttpError(400, "otlp payload contained no valid spans");
  if (grouped.size > LIMITS.maxTracesPerRequest) throw new HttpError(400, "too many traces");
  const traces: NormalizedTrace[] = [];
  for (const [traceId, bucket] of grouped) {
    if (bucket.spans.length > LIMITS.maxSpansPerTrace) {
      throw new HttpError(400, "too many spans in a trace");
    }
    const ids = new Set(bucket.spans.map((span) => span.spanId));
    if (ids.size !== bucket.spans.length) throw new HttpError(400, "duplicate span id");
    traces.push({
      traceId,
      name: traceName(bucket.spans, bucket.resource),
      serviceName: stringAttr(bucket.resource, "service.name"),
      agentName:
        bucket.spans.find((span) => span.agentName)?.agentName ??
        stringAttr(bucket.resource, "gen_ai.agent.name"),
      conversationId: bucket.spans.find((span) => span.attributes["gen_ai.conversation.id"])
        ? stringAttr(
            attrRecord(
              bucket.spans.find((span) => span.attributes["gen_ai.conversation.id"])?.attributes,
            ),
            "gen_ai.conversation.id",
          )
        : null,
      spans: bucket.spans,
    });
  }
  return { traces, rejectedSpans };
}

function attrRecord(value: Record<string, unknown> | undefined): Record<string, unknown> {
  return value ?? {};
}

function convertSpan(raw: unknown, now: number): { traceId: string; span: NormalizedSpan } | null {
  if (!raw || typeof raw !== "object") return null;
  const traceId = idFrom(raw, "traceId", "trace");
  const spanId = idFrom(raw, "spanId", "span");
  if (!traceId || !spanId) return null;
  const startedAt = unixNanoToMs(field(raw, "startTimeUnixNano"));
  const endedAt = unixNanoToMs(field(raw, "endTimeUnixNano"));
  if (startedAt === null || endedAt === null) return null;
  try {
    assertTime(startedAt, endedAt, now);
  } catch {
    return null;
  }
  const attributes = readAttributes(field(raw, "attributes"));
  const events = readEvents(field(raw, "events"));
  const operation = stringAttr(attributes, "gen_ai.operation.name");
  const kind = kindFromOperation(operation, "internal");
  const status = readStatus(field(raw, "status"));
  const name = stringField(raw, "name") ?? operation ?? "span";
  if (name.length > LIMITS.maxNameLength) return null;
  const input = firstDefined([
    attributes["gen_ai.input.messages"],
    attributes["gen_ai.system_instructions"],
    kind === "tool" ? attributes["gen_ai.tool.call.arguments"] : undefined,
    kind === "retrieval" ? attributes["gen_ai.retrieval.query.text"] : undefined,
    events.input,
  ]);
  const output = firstDefined([
    attributes["gen_ai.output.messages"],
    kind === "tool" ? attributes["gen_ai.tool.call.result"] : undefined,
    kind === "retrieval" ? attributes["gen_ai.retrieval.documents"] : undefined,
    events.output,
  ]);
  try {
    if (input !== undefined) assertBoundedJson(input);
    if (output !== undefined) assertBoundedJson(output);
  } catch {
    return null;
  }
  const kept = stripContent(attributes);
  return {
    traceId,
    span: {
      spanId,
      parentSpanId: idFrom(raw, "parentSpanId", "span"),
      name,
      kind,
      operation,
      status,
      provider: stringAttr(attributes, "gen_ai.provider.name"),
      requestModel: stringAttr(attributes, "gen_ai.request.model"),
      responseModel: stringAttr(attributes, "gen_ai.response.model"),
      startedAt,
      endedAt,
      inputTokens: intAttr(attributes, "gen_ai.usage.input_tokens"),
      outputTokens: intAttr(attributes, "gen_ai.usage.output_tokens"),
      cacheReadTokens: intAttr(attributes, "gen_ai.usage.cache_read.input_tokens"),
      reasoningTokens: intAttr(attributes, "gen_ai.usage.reasoning.output_tokens"),
      finishReasons: stringList(attributes["gen_ai.response.finish_reasons"]),
      toolName: stringAttr(attributes, "gen_ai.tool.name"),
      agentName: stringAttr(attributes, "gen_ai.agent.name"),
      errorMessage: status === "error" ? errorMessage(field(raw, "status")) : null,
      attributes: (redact(kept) ?? {}) as Record<string, unknown>,
      input: input === undefined ? null : redact(input),
      output: output === undefined ? null : redact(output),
    },
  };
}

function stripContent(attributes: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(attributes)) {
    if (CONTENT_ATTRIBUTE_KEYS.has(key)) continue;
    if (count >= LIMITS.maxAttributes) break;
    if (typeof value === "string" && value.length > LIMITS.maxAttributeString) continue;
    output[key] = value;
    count += 1;
  }
  return output;
}

function traceName(spans: NormalizedSpan[], resource: Record<string, unknown>): string {
  const agent = spans.find((span) => span.agentName)?.agentName;
  if (agent) return agent.slice(0, LIMITS.maxNameLength);
  const service = stringAttr(resource, "service.name");
  const root = spans.find((span) => !span.parentSpanId) ?? spans[0];
  const base = root?.name ?? "trace";
  return (service ? `${service}: ${base}` : base).slice(0, LIMITS.maxNameLength);
}

function readStatus(status: unknown): RunStatus {
  if (!status || typeof status !== "object") return "unset";
  const code = field(status, "code");
  if (code === 2 || code === "STATUS_CODE_ERROR" || code === "ERROR") return "error";
  if (code === 1 || code === "STATUS_CODE_OK" || code === "OK") return "ok";
  return "unset";
}

function errorMessage(status: unknown): string | null {
  if (!status || typeof status !== "object") return null;
  const message = stringField(status, "message");
  return message ? message.slice(0, LIMITS.maxErrorMessage) : null;
}

function readEvents(raw: unknown): { input?: unknown; output?: unknown } {
  if (!Array.isArray(raw)) return {};
  const input: unknown[] = [];
  const output: unknown[] = [];
  for (const event of raw.slice(0, 50)) {
    if (!event || typeof event !== "object") continue;
    const name = stringField(event, "name") ?? "";
    const attributes = readAttributes(field(event, "attributes"));
    if (
      name === "gen_ai.content.prompt" ||
      name === "gen_ai.user.message" ||
      name === "gen_ai.system.message"
    ) {
      input.push(attributes["gen_ai.prompt"] ?? attributes["content"] ?? attributes);
    } else if (name === "gen_ai.choice" || name === "gen_ai.assistant.message") {
      output.push(attributes["gen_ai.completion"] ?? attributes["content"] ?? attributes);
    }
  }
  return {
    input: input.length > 0 ? input : undefined,
    output: output.length > 0 ? output : undefined,
  };
}

function readAttributes(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const output: Record<string, unknown> = {};
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const key = stringField(entry, "key");
      if (!key || key === "__proto__" || key === "constructor" || key === "prototype") continue;
      output[key] = unwrapAny(field(entry, "value"));
    }
    return output;
  }
  if (typeof raw === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      output[key] = unwrapAny(value);
    }
    return output;
  }
  return {};
}

function unwrapAny(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if ("stringValue" in record) return record.stringValue;
  if ("intValue" in record) return numberFrom(record.intValue);
  if ("doubleValue" in record) return numberFrom(record.doubleValue);
  if ("boolValue" in record) return Boolean(record.boolValue);
  if ("bytesValue" in record) return record.bytesValue;
  if ("arrayValue" in record) {
    const array = record.arrayValue;
    if (
      array &&
      typeof array === "object" &&
      Array.isArray((array as { values?: unknown }).values)
    ) {
      return (array as { values: unknown[] }).values.map((entry) => unwrapAny(entry));
    }
    if (Array.isArray(array)) return array.map((entry) => unwrapAny(entry));
  }
  if ("kvlistValue" in record) {
    const list = record.kvlistValue;
    if (list && typeof list === "object")
      return readAttributes((list as { values?: unknown }).values ?? list);
  }
  return value;
}

function idFrom(source: object, key: string, kind: "trace" | "span"): string | null {
  const value = field(source, key);
  if (typeof value !== "string" || value.length === 0) return null;
  const hex = normalizeHexId(value, kind);
  if (hex) return hex;
  return hexFromBase64(value, kind);
}

function hexFromBase64(value: string, kind: "trace" | "span"): string | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const expect = kind === "trace" ? 16 : 8;
    if (bytes.length !== expect) return null;
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function unixNanoToMs(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint")
    return null;
  try {
    const nano = BigInt(value);
    if (nano < 0n) return null;
    const ms = nano / 1_000_000n;
    if (ms > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(ms);
  } catch {
    return null;
  }
}

function stringAttr(attributes: Record<string, unknown>, key: string): string | null {
  const value = attributes[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return trimmed;
}

function intAttr(attributes: Record<string, unknown>, key: string): number | null {
  const value = numberFrom(attributes[key]);
  if (value === null || !Number.isInteger(value) || value < 0 || value > LIMITS.maxTokens)
    return null;
  return value;
}

function numberFrom(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string").slice(0, 8);
}

function firstDefined(values: unknown[]): unknown {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function arrayField(source: object, key: string): unknown[] {
  const value = field(source, key);
  return Array.isArray(value) ? value : [];
}

function objectField(source: object, key: string): Record<string, unknown> | null {
  const value = field(source, key);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringField(source: object, key: string): string | null {
  const value = field(source, key);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function field(source: object, key: string): unknown {
  return (source as Record<string, unknown>)[key];
}

export function spanKindFor(operation: string | null): SpanKind {
  return kindFromOperation(operation);
}
