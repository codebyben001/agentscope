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
  randomHex,
  type NormalizedTrace,
  type RunStatus,
  type SpanPublic,
  type TraceDetail,
  type TraceSummary,
} from "@agentscope/core";
import type { PayloadStore } from "./payloads.js";
import type { Sql } from "./sql.js";

export interface ApiKeyRecord {
  projectId: string;
  revoked: boolean;
}

export interface ListQuery {
  projectId: string;
  q?: string;
  status?: RunStatus;
  model?: string;
  limit: number;
  cursor?: string;
}

export interface ListResult {
  traces: TraceSummary[];
  nextCursor: string | null;
}

export interface TraceStore {
  ingest(projectId: string, traces: NormalizedTrace[], demo: boolean): Promise<void>;
  ensureDemo(): Promise<void>;
  list(query: ListQuery): Promise<ListResult>;
  get(id: string, projectId: string): Promise<TraceDetail | null>;
  insertApiKey(input: {
    id: string;
    projectId: string;
    projectName: string;
    name: string;
    prefix: string;
    hash: string;
    createdAt: number;
  }): Promise<void>;
  findApiKey(hash: string): Promise<ApiKeyRecord | null>;
  revokeApiKey(hash: string, revokedAt: number): Promise<void>;
}

interface TraceRow {
  id: string;
  project_id: string;
  name: string;
  status: RunStatus;
  service_name: string | null;
  agent_name: string | null;
  conversation_id: string | null;
  started_at: number;
  ended_at: number;
  duration_ms: number;
  span_count: number;
  input_tokens: number;
  output_tokens: number;
  cost_micro_usd: number | null;
  cost_complete: number;
  error_message: string | null;
  demo: number;
  price_version: string | null;
}

interface SpanRow {
  trace_id: string;
  id: string;
  parent_span_id: string | null;
  name: string;
  kind: SpanPublic["kind"];
  operation: string | null;
  status: RunStatus;
  provider: string | null;
  request_model: string | null;
  response_model: string | null;
  started_at: number;
  ended_at: number;
  duration_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  reasoning_tokens: number | null;
  cost_micro_usd: number | null;
  price_version: string | null;
  finish_reasons: string | null;
  tool_name: string | null;
  agent_name: string | null;
  error_message: string | null;
  attributes_json: string | null;
  input_inline: string | null;
  output_inline: string | null;
  input_r2_key: string | null;
  output_r2_key: string | null;
}

export class SqlTraceStore implements TraceStore {
  constructor(
    private readonly sql: Sql,
    private readonly payloads: PayloadStore,
  ) {}

  async insertApiKey(input: {
    id: string;
    projectId: string;
    projectName: string;
    name: string;
    prefix: string;
    hash: string;
    createdAt: number;
  }): Promise<void> {
    await this.sql.batch([
      {
        sql: "INSERT OR IGNORE INTO projects (id, name, created_at) VALUES (?, ?, ?)",
        params: [input.projectId, input.projectName, input.createdAt],
      },
      {
        sql: `INSERT INTO api_keys (id, project_id, name, key_prefix, key_hash, created_at, revoked_at)
              VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        params: [input.id, input.projectId, input.name, input.prefix, input.hash, input.createdAt],
      },
    ]);
  }

  async findApiKey(hash: string): Promise<ApiKeyRecord | null> {
    const row = await this.sql.first<{ project_id: string; revoked_at: number | null }>(
      "SELECT project_id, revoked_at FROM api_keys WHERE key_hash = ?",
      [hash],
    );
    if (!row) return null;
    return { projectId: row.project_id, revoked: row.revoked_at !== null };
  }

  async revokeApiKey(hash: string, revokedAt: number): Promise<void> {
    await this.sql.run("UPDATE api_keys SET revoked_at = ? WHERE key_hash = ?", [revokedAt, hash]);
  }

  async ensureDemo(): Promise<void> {
    const row = await this.sql.first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM traces WHERE demo = 1 AND published = 1",
    );
    if ((row?.n ?? 0) >= demoTraces().length) return;
    for (const trace of demoTraces()) {
      const existing = await this.sql.first<{ published: number }>(
        "SELECT published FROM traces WHERE id = ?",
        [trace.traceId],
      );
      if (existing?.published === 1) continue;
      await this.insertPrepared(DEMO_PROJECT_ID, trace, true);
    }
  }

  async ingest(projectId: string, traces: NormalizedTrace[], demo: boolean): Promise<void> {
    for (const trace of traces) {
      if (!demo && isReservedDemoTraceId(trace.traceId)) {
        throw new HttpError(409, "demo traces are read-only");
      }
      await this.insertPrepared(projectId, trace, demo);
    }
  }

  async list(query: ListQuery): Promise<ListResult> {
    const where: string[] = ["project_id = ?", "published = 1"];
    const params: unknown[] = [query.projectId];
    if (query.status) {
      where.push("status = ?");
      params.push(query.status);
    }
    if (query.q) {
      const pattern = escapeLike(query.q);
      where.push(
        "(name LIKE ? ESCAPE '\\' OR agent_name LIKE ? ESCAPE '\\' OR service_name LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern);
    }
    if (query.model) {
      const pattern = escapeLike(query.model);
      where.push(
        `EXISTS (SELECT 1 FROM spans s WHERE s.trace_id = traces.id AND (s.request_model LIKE ? ESCAPE '\\' OR s.response_model LIKE ? ESCAPE '\\'))`,
      );
      params.push(pattern, pattern);
    }
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new HttpError(400, "invalid cursor");
    if (cursor) {
      where.push("(started_at < ? OR (started_at = ? AND id < ?))");
      params.push(cursor.startedAt, cursor.startedAt, cursor.id);
    }
    const limit = query.limit;
    params.push(limit + 1);
    const sql = `SELECT * FROM traces ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY started_at DESC, id DESC LIMIT ?`;
    const rows = await this.sql.all<TraceRow>(sql, params);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last ? encodeCursor(last.started_at, last.id) : null;
    return { traces: page.map(toSummary), nextCursor };
  }

  async get(id: string, projectId: string): Promise<TraceDetail | null> {
    const rows = await this.sql.all<TraceRow & { span_json: string | null }>(
      `SELECT t.*, (
         SELECT json_group_array(json_object(
           'trace_id', s.trace_id,
           'id', s.id,
           'parent_span_id', s.parent_span_id,
           'name', s.name,
           'kind', s.kind,
           'operation', s.operation,
           'status', s.status,
           'provider', s.provider,
           'request_model', s.request_model,
           'response_model', s.response_model,
           'started_at', s.started_at,
           'ended_at', s.ended_at,
           'duration_ms', s.duration_ms,
           'input_tokens', s.input_tokens,
           'output_tokens', s.output_tokens,
           'cache_read_tokens', s.cache_read_tokens,
           'reasoning_tokens', s.reasoning_tokens,
           'cost_micro_usd', s.cost_micro_usd,
           'price_version', s.price_version,
           'finish_reasons', s.finish_reasons,
           'tool_name', s.tool_name,
           'agent_name', s.agent_name,
           'error_message', s.error_message,
           'attributes_json', s.attributes_json,
           'input_inline', s.input_inline,
           'output_inline', s.output_inline,
           'input_r2_key', s.input_r2_key,
           'output_r2_key', s.output_r2_key
         ))
         FROM spans s WHERE s.trace_id = t.id
       ) AS span_json
       FROM traces t
       WHERE t.id = ? AND t.project_id = ? AND t.published = 1`,
      [id, projectId],
    );
    const trace = rows[0];
    if (!trace) return null;
    const spans = parseSpanSnapshot(trace.span_json);
    const publicSpans: SpanPublic[] = [];
    for (const span of spans) publicSpans.push(await this.hydrate(span));
    return {
      trace: toSummary(trace),
      spans: publicSpans,
      breakdown: breakdownOf(publicSpans),
    };
  }

  private async hydrate(span: SpanRow): Promise<SpanPublic> {
    return {
      id: span.id,
      parentSpanId: span.parent_span_id,
      name: span.name,
      kind: span.kind,
      operation: span.operation,
      status: span.status,
      provider: span.provider,
      requestModel: span.request_model,
      responseModel: span.response_model,
      startedAt: span.started_at,
      endedAt: span.ended_at,
      durationMs: span.duration_ms,
      inputTokens: span.input_tokens,
      outputTokens: span.output_tokens,
      cacheReadTokens: span.cache_read_tokens,
      reasoningTokens: span.reasoning_tokens,
      costMicroUsd: span.cost_micro_usd,
      priceVersion: span.price_version,
      finishReasons: parseStringArray(span.finish_reasons),
      toolName: span.tool_name,
      agentName: span.agent_name,
      errorMessage: span.error_message,
      attributes: parseObject(span.attributes_json),
      input: await this.readPayload(span.input_inline, span.input_r2_key),
      output: await this.readPayload(span.output_inline, span.output_r2_key),
    };
  }

  private async readPayload(inline: string | null, key: string | null): Promise<unknown> {
    const raw = inline ?? (key ? await this.payloads.get(key) : null);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }

  private async insertPrepared(
    projectId: string,
    trace: NormalizedTrace,
    demo: boolean,
  ): Promise<void> {
    const prepared = prepareTrace(trace);
    await this.sql.run(
      `INSERT INTO traces (
          id, project_id, name, status, service_name, agent_name, conversation_id,
          started_at, ended_at, duration_ms, span_count, input_tokens, output_tokens,
          cost_micro_usd, cost_complete, error_message, demo, price_version, published
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT(id) DO NOTHING`,
      [
        prepared.summary.id,
        projectId,
        prepared.summary.name,
        prepared.summary.status,
        prepared.summary.serviceName,
        prepared.summary.agentName,
        prepared.summary.conversationId,
        prepared.summary.startedAt,
        prepared.summary.endedAt,
        prepared.summary.durationMs,
        prepared.summary.spanCount,
        prepared.summary.inputTokens,
        prepared.summary.outputTokens,
        prepared.summary.costMicroUsd,
        prepared.summary.costComplete ? 1 : 0,
        prepared.summary.errorMessage,
        demo ? 1 : 0,
        prepared.summary.priceVersion,
      ],
    );
    const owner = await this.sql.first<{ project_id: string; demo: number }>(
      "SELECT project_id, demo FROM traces WHERE id = ?",
      [trace.traceId],
    );
    if (!owner) throw new HttpError(503, "store unavailable");
    if (owner.demo === 1 && !demo) throw new HttpError(409, "demo traces are read-only");
    if (owner.project_id !== projectId) {
      throw new HttpError(409, "trace belongs to another project");
    }

    const version = randomHex(8);
    const staged: { inputKey: string | null; outputKey: string | null }[] = [];
    for (const span of prepared.spans) {
      let inputKey: string | null = null;
      let outputKey: string | null = null;
      if (span.inputExternal) {
        inputKey = `${payloadKey(projectId, trace.traceId, span.id, "input")}/v/${version}`;
        await this.payloads.put(inputKey, span.inputExternal);
      }
      if (span.outputExternal) {
        outputKey = `${payloadKey(projectId, trace.traceId, span.id, "output")}/v/${version}`;
        await this.payloads.put(outputKey, span.outputExternal);
      }
      staged.push({ inputKey, outputKey });
    }

    const statements: { sql: string; params: unknown[] }[] = [
      {
        sql: `UPDATE traces SET
          name = ?, status = ?, service_name = ?, agent_name = ?, conversation_id = ?,
          started_at = ?, ended_at = ?, duration_ms = ?, span_count = ?, input_tokens = ?,
          output_tokens = ?, cost_micro_usd = ?, cost_complete = ?, error_message = ?,
          price_version = ?, published = 1
        WHERE id = ? AND project_id = ?`,
        params: [
          prepared.summary.name,
          prepared.summary.status,
          prepared.summary.serviceName,
          prepared.summary.agentName,
          prepared.summary.conversationId,
          prepared.summary.startedAt,
          prepared.summary.endedAt,
          prepared.summary.durationMs,
          prepared.summary.spanCount,
          prepared.summary.inputTokens,
          prepared.summary.outputTokens,
          prepared.summary.costMicroUsd,
          prepared.summary.costComplete ? 1 : 0,
          prepared.summary.errorMessage,
          prepared.summary.priceVersion,
          trace.traceId,
          projectId,
        ],
      },
    ];
    for (const [index, span] of prepared.spans.entries()) {
      const inputKey = staged[index]?.inputKey ?? null;
      const outputKey = staged[index]?.outputKey ?? null;
      statements.push({
        sql: `INSERT INTO spans (
          trace_id, id, parent_span_id, name, kind, operation, status, provider, request_model, response_model,
          started_at, ended_at, duration_ms, input_tokens, output_tokens, cache_read_tokens, reasoning_tokens,
          cost_micro_usd, price_version, finish_reasons, tool_name, agent_name, error_message, attributes_json,
          input_inline, output_inline, input_r2_key, output_r2_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(trace_id, id) DO UPDATE SET
          parent_span_id = excluded.parent_span_id,
          name = excluded.name,
          kind = excluded.kind,
          operation = excluded.operation,
          status = excluded.status,
          provider = excluded.provider,
          request_model = excluded.request_model,
          response_model = excluded.response_model,
          started_at = excluded.started_at,
          ended_at = excluded.ended_at,
          duration_ms = excluded.duration_ms,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          cache_read_tokens = excluded.cache_read_tokens,
          reasoning_tokens = excluded.reasoning_tokens,
          cost_micro_usd = excluded.cost_micro_usd,
          price_version = excluded.price_version,
          finish_reasons = excluded.finish_reasons,
          tool_name = excluded.tool_name,
          agent_name = excluded.agent_name,
          error_message = excluded.error_message,
          attributes_json = excluded.attributes_json,
          input_inline = excluded.input_inline,
          output_inline = excluded.output_inline,
          input_r2_key = excluded.input_r2_key,
          output_r2_key = excluded.output_r2_key
        WHERE EXISTS (
          SELECT 1 FROM traces WHERE traces.id = spans.trace_id AND traces.project_id = ?
        )`,
        params: [
          trace.traceId,
          span.id,
          span.parentSpanId,
          span.name,
          span.kind,
          span.operation,
          span.status,
          span.provider,
          span.requestModel,
          span.responseModel,
          span.startedAt,
          span.endedAt,
          span.durationMs,
          span.inputTokens,
          span.outputTokens,
          span.cacheReadTokens,
          span.reasoningTokens,
          span.costMicroUsd,
          span.priceVersion,
          JSON.stringify(span.finishReasons),
          span.toolName,
          span.agentName,
          span.errorMessage,
          JSON.stringify(span.attributes),
          span.inputInline,
          span.outputInline,
          inputKey,
          outputKey,
          projectId,
        ],
      });
    }
    const spanIds = prepared.spans.map((span) => span.id);
    statements.push({
      sql: `DELETE FROM spans WHERE trace_id = ? AND id NOT IN (${spanIds.map(() => "?").join(", ")})
            AND EXISTS (SELECT 1 FROM traces WHERE traces.id = ? AND traces.project_id = ?)`,
      params: [trace.traceId, ...spanIds, trace.traceId, projectId],
    });
    statements.push({ sql: RECOMPUTE_SQL, params: [trace.traceId, projectId] });
    await this.sql.batch(statements);
  }
}

const RECOMPUTE_SQL = `
UPDATE traces SET
  span_count = (SELECT COUNT(*) FROM spans WHERE trace_id = ?1),
  input_tokens = (SELECT COALESCE(SUM(COALESCE(input_tokens, 0)), 0) FROM spans WHERE trace_id = ?1),
  output_tokens = (SELECT COALESCE(SUM(COALESCE(output_tokens, 0)), 0) FROM spans WHERE trace_id = ?1),
  started_at = (SELECT MIN(started_at) FROM spans WHERE trace_id = ?1),
  ended_at = (SELECT MAX(ended_at) FROM spans WHERE trace_id = ?1),
  duration_ms = (
    SELECT MAX(ended_at) - MIN(started_at) FROM spans WHERE trace_id = ?1
  ),
  status = CASE
    WHEN EXISTS (SELECT 1 FROM spans WHERE trace_id = ?1 AND status = 'error') THEN 'error'
    WHEN EXISTS (SELECT 1 FROM spans WHERE trace_id = ?1 AND status = 'ok') THEN 'ok'
    ELSE 'unset'
  END,
  error_message = (
    SELECT error_message FROM spans
    WHERE trace_id = ?1 AND status = 'error' AND error_message IS NOT NULL
    ORDER BY started_at ASC LIMIT 1
  ),
  cost_complete = CASE WHEN EXISTS (
    SELECT 1 FROM spans
    WHERE trace_id = ?1 AND kind = 'llm' AND cost_micro_usd IS NULL
      AND COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) > 0
  ) THEN 0 ELSE 1 END,
  cost_micro_usd = (
    SELECT CASE
      WHEN COUNT(cost_micro_usd) = 0 AND SUM(
        CASE WHEN kind = 'llm' AND COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) > 0 THEN 1 ELSE 0 END
      ) > 0 THEN NULL
      ELSE COALESCE(SUM(cost_micro_usd), 0)
    END
    FROM spans WHERE trace_id = ?1
  ),
  price_version = (
    SELECT price_version FROM spans WHERE trace_id = ?1 AND price_version IS NOT NULL LIMIT 1
  )
WHERE id = ?1 AND project_id = ?2
`;

function toSummary(row: TraceRow): TraceSummary {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    serviceName: row.service_name,
    agentName: row.agent_name,
    conversationId: row.conversation_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
    spanCount: row.span_count,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    costMicroUsd: row.cost_micro_usd,
    costComplete: row.cost_complete === 1,
    errorMessage: row.error_message,
    demo: row.demo === 1,
    priceVersion: row.price_version,
  };
}

function parseStringArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function parseSpanSnapshot(value: string | null): SpanRow[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is SpanRow => Boolean(entry) && typeof entry === "object")
      .sort((left, right) => left.started_at - right.started_at || left.id.localeCompare(right.id));
  } catch {
    return [];
  }
}

function parseObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
