import {
  breakdownOf,
  decodeCursor,
  DEMO_PROJECT_ID,
  demoTraces,
  encodeCursor,
  escapeLike,
  HttpError,
  isReservedDemoTraceId,
  payloadKey,
  prepareTrace,
  type NormalizedTrace,
  type SpanPublic,
  type TraceDetail,
  type TraceSummary,
} from "@agentscope/core";
import type { PayloadStore } from "./payloads.js";
import type { ApiKeyRecord, ListQuery, ListResult, TraceStore } from "./sql-store.js";

interface StoredTrace {
  projectId: string;
  demo: boolean;
  summary: TraceSummary;
  spans: SpanPublic[];
}

export class MemoryTraceStore implements TraceStore {
  private readonly traces = new Map<string, StoredTrace>();
  private readonly keys = new Map<string, ApiKeyRecord>();

  constructor(private readonly payloads: PayloadStore) {}

  async insertApiKey(input: {
    id: string;
    projectId: string;
    projectName: string;
    name: string;
    prefix: string;
    hash: string;
    createdAt: number;
  }): Promise<void> {
    this.keys.set(input.hash, { projectId: input.projectId, revoked: false });
  }

  async findApiKey(hash: string): Promise<ApiKeyRecord | null> {
    return this.keys.get(hash) ?? null;
  }

  async revokeApiKey(hash: string, _revokedAt: number): Promise<void> {
    const record = this.keys.get(hash);
    if (record) record.revoked = true;
  }

  async ensureDemo(): Promise<void> {
    const count = [...this.traces.values()].filter((trace) => trace.demo).length;
    if (count >= demoTraces().length) return;
    for (const trace of demoTraces()) {
      if (this.traces.has(trace.traceId)) continue;
      await this.write(DEMO_PROJECT_ID, trace, true);
    }
  }

  async ingest(projectId: string, traces: NormalizedTrace[], demo: boolean): Promise<void> {
    for (const trace of traces) {
      if (!demo && isReservedDemoTraceId(trace.traceId)) {
        throw new HttpError(409, "demo traces are read-only");
      }
      const existing = this.traces.get(trace.traceId);
      if (existing?.demo) throw new HttpError(409, "demo traces are read-only");
      if (existing && existing.projectId !== projectId)
        throw new HttpError(409, "trace belongs to another project");
      await this.write(projectId, trace, demo);
    }
  }

  async list(query: ListQuery): Promise<ListResult> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new HttpError(400, "invalid cursor");
    const needle = query.q?.toLowerCase();
    const modelNeedle = query.model?.toLowerCase();
    const filtered = [...this.traces.values()]
      .filter((trace) => (query.demoOnly ? trace.demo : true))
      .filter((trace) => (query.status ? trace.summary.status === query.status : true))
      .filter((trace) => {
        if (!needle) return true;
        const hay = [
          trace.summary.name,
          trace.summary.agentName ?? "",
          trace.summary.serviceName ?? "",
        ]
          .join("\n")
          .toLowerCase();
        return includesLiteral(hay, needle);
      })
      .filter((trace) => {
        if (!modelNeedle) return true;
        return trace.spans.some((span) => {
          const model = `${span.requestModel ?? ""}\n${span.responseModel ?? ""}`.toLowerCase();
          return includesLiteral(model, modelNeedle);
        });
      })
      .sort(
        (a, b) =>
          b.summary.startedAt - a.summary.startedAt || (a.summary.id < b.summary.id ? 1 : -1),
      );
    const sliced = cursor
      ? filtered.filter(
          (trace) =>
            trace.summary.startedAt < cursor.startedAt ||
            (trace.summary.startedAt === cursor.startedAt && trace.summary.id < cursor.id),
        )
      : filtered;
    const page = sliced.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      traces: page.map((trace) => trace.summary),
      nextCursor:
        sliced.length > query.limit && last
          ? encodeCursor(last.summary.startedAt, last.summary.id)
          : null,
    };
  }

  async get(id: string, demoOnly: boolean): Promise<TraceDetail | null> {
    const trace = this.traces.get(id);
    if (!trace) return null;
    if (demoOnly && !trace.demo) return null;
    return { trace: trace.summary, spans: trace.spans, breakdown: breakdownOf(trace.spans) };
  }

  private async write(projectId: string, trace: NormalizedTrace, demo: boolean): Promise<void> {
    const prepared = prepareTrace(trace);
    const spans: SpanPublic[] = [];
    for (const span of prepared.spans) {
      let input = span.input;
      let output = span.output;
      if (span.inputExternal) {
        const key = payloadKey(projectId, trace.traceId, span.id, "input");
        await this.payloads.put(key, span.inputExternal);
        input = JSON.parse(span.inputExternal) as unknown;
      }
      if (span.outputExternal) {
        const key = payloadKey(projectId, trace.traceId, span.id, "output");
        await this.payloads.put(key, span.outputExternal);
        output = JSON.parse(span.outputExternal) as unknown;
      }
      spans.push({
        id: span.id,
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
        durationMs: span.durationMs,
        inputTokens: span.inputTokens,
        outputTokens: span.outputTokens,
        cacheReadTokens: span.cacheReadTokens,
        reasoningTokens: span.reasoningTokens,
        costMicroUsd: span.costMicroUsd,
        priceVersion: span.priceVersion,
        finishReasons: span.finishReasons,
        toolName: span.toolName,
        agentName: span.agentName,
        errorMessage: span.errorMessage,
        attributes: span.attributes,
        input,
        output,
      });
    }
    this.traces.set(trace.traceId, {
      projectId,
      demo,
      summary: { ...prepared.summary, demo },
      spans,
    });
  }
}

function includesLiteral(haystack: string, needle: string): boolean {
  const pattern = escapeLike(needle);
  const body = pattern.slice(1, -1).replace(/\\([\\%_])/g, "$1");
  return haystack.includes(body.toLowerCase());
}
