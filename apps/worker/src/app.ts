import {
  breakdownOf,
  decodeUtf8,
  diffLines,
  HttpError,
  isApiKeyShape,
  isHttpError,
  isTraceId,
  LIMITS,
  MemoryRateLimiter,
  MOCK_REPLAY_LABEL,
  MockProvider,
  parseJson,
  parseNativeIngest,
  parseOtlpJson,
  parseReplayCommand,
  payloadText,
  PRICE_TABLE_VERSION,
  readLimitedBody,
  sha256Hex,
  suggestPrompt,
  type CompletionProvider,
  type TraceDetail,
} from "@agentscope/core";
import { Hono } from "hono";
import { securityHeaders } from "./headers.js";
import type { TraceStore } from "./sql-store.js";

export const DEMO_ONLY_ERROR = "demo-only";

export function resolveDemoMode(value: unknown): boolean {
  return String(value ?? "") !== "false";
}

export interface AppConfig {
  demoMode: boolean;
  replayEnabled: boolean;
  replayProviderId: "mock" | "openai" | "anthropic";
  deployedCommit: string;
  now?: () => number;
}

export interface AppDependencies {
  store: TraceStore;
  config: AppConfig;
  providers: Record<string, CompletionProvider>;
  limiter?: MemoryRateLimiter;
}

const READ_LIMIT = 120;
const REPLAY_LIMIT = 20;
const INGEST_LIMIT = 60;

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();
  const limiter =
    deps.limiter ??
    new MemoryRateLimiter({ read: READ_LIMIT, replay: REPLAY_LIMIT, ingest: INGEST_LIMIT });
  const now = deps.config.now ?? (() => Date.now());
  const mock = deps.providers.mock ?? new MockProvider();

  app.use("*", async (c, next) => {
    try {
      await next();
    } finally {
      securityHeaders(c.res.headers);
      if (c.req.path.startsWith("/api/") || c.req.path.startsWith("/v1/")) {
        c.res.headers.set("cache-control", "no-store");
      }
    }
  });

  app.use("*", async (c, next) => {
    if (deps.config.demoMode && isDemoBlockedPath(c.req.path)) {
      return c.json({ error: DEMO_ONLY_ERROR }, 403);
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/meta", (c) => {
    const provider = selectedProvider(deps, mock);
    return c.json({
      name: "agentscope",
      demoMode: deps.config.demoMode,
      deployedCommit: deps.config.deployedCommit,
      dataSource: deps.config.demoMode ? "synthetic" : "project",
      replay: replayDescriptor(provider.id),
      priceTable: {
        version: PRICE_TABLE_VERSION,
        note: "Estimates from published standard list prices. Not an invoice.",
      },
    });
  });

  app.get("/api/traces", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "read", project.projectId);
    const q = optionalQuery(c.req.query("q"), LIMITS.maxQueryChars);
    const model = optionalQuery(c.req.query("model"), 128);
    const statusRaw = c.req.query("status");
    const status = statusRaw && statusRaw !== "all" ? parseStatus(statusRaw) : undefined;
    const limitParam = parseLimit(c.req.query("limit"));
    const cursor = c.req.query("cursor") ?? undefined;
    const value = await callStore(() =>
      deps.store.list({
        projectId: project.projectId,
        ...(q ? { q } : {}),
        ...(model ? { model } : {}),
        ...(status ? { status } : {}),
        limit: limitParam,
        ...(cursor ? { cursor } : {}),
      }),
    );
    return c.json(value);
  });

  app.get("/api/traces/:id", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "read", project.projectId);
    const id = c.req.param("id").toLowerCase();
    if (!isTraceId(id)) throw new HttpError(400, "invalid trace id");
    const value = await callStore(() => deps.store.get(id, project.projectId));
    if (!value) throw new HttpError(404, "trace not found");
    return c.json({ ...value, suggest: suggestMap(value) });
  });

  app.get("/api/diff", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "read", project.projectId);
    const leftId = (c.req.query("left") ?? "").toLowerCase();
    const rightId = (c.req.query("right") ?? "").toLowerCase();
    if (!isTraceId(leftId) || !isTraceId(rightId)) throw new HttpError(400, "invalid trace id");
    if (leftId === rightId) throw new HttpError(400, "pick two different traces");
    const value = await callStore(async () => {
      const left = await deps.store.get(leftId, project.projectId);
      const right = await deps.store.get(rightId, project.projectId);
      if (!left || !right) return null;
      return buildDiff(left, right);
    });
    if (!value) throw new HttpError(404, "trace not found");
    return c.json(value);
  });

  app.post("/api/replay", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "replay", project.projectId);
    const body = await readJson(c.req.raw);
    const command = parseReplayCommand(body);
    const value = await callStore(() => deps.store.get(command.traceId, project.projectId));
    if (!value) throw new HttpError(404, "trace not found");
    const span = value.spans.find((entry) => entry.id === command.spanId);
    if (!span) throw new HttpError(404, "span not found");
    if (span.kind !== "llm") throw new HttpError(400, "replay is only available for llm spans");
    const model = span.requestModel ?? span.responseModel;
    if (!model) throw new HttpError(400, "span has no model");
    const provider = selectedProvider(deps, mock);
    const result = await provider.complete({
      model,
      prompt: command.prompt,
      ...(command.system !== undefined ? { system: command.system } : {}),
    });
    return c.json(result);
  });

  app.post("/api/v1/ingest", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "ingest", project.projectId);
    const body = await readJson(c.req.raw);
    const traces = parseNativeIngest(body, now());
    try {
      await deps.store.ingest(project.projectId, traces, false);
    } catch (error) {
      if (isHttpError(error)) throw error;
      throw new HttpError(503, "store unavailable");
    }
    return c.json({ accepted: traces.length });
  });

  app.post("/v1/traces", async (c) => {
    const project = await authenticate(c.req.raw, deps.store);
    limit(limiter, "ingest", project.projectId);
    const bytes = await readLimitedBody(c.req.raw, LIMITS.maxBodyBytes);
    const contentType =
      (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    const document = await decodeOtlp(contentType, bytes);
    const result = parseOtlpJson(document, now());
    try {
      await deps.store.ingest(project.projectId, result.traces, false);
    } catch (error) {
      if (isHttpError(error)) throw error;
      throw new HttpError(503, "store unavailable");
    }
    return c.json({ partialSuccess: { rejectedSpans: result.rejectedSpans } });
  });

  app.onError((error, c) => {
    securityHeaders(c.res.headers);
    c.res.headers.set("cache-control", "no-store");
    if (error instanceof RateLimitError) {
      c.header("retry-after", String(error.retryAfterSec));
      return c.json({ error: error.message }, 429);
    }
    if (isHttpError(error)) return c.json({ error: error.message }, error.status as 400);
    console.error(
      JSON.stringify({
        level: "error",
        msg: "unhandled",
        name: error instanceof Error ? error.name : "Error",
      }),
    );
    return c.json({ error: "internal error" }, 500);
  });

  return app;
}

function isDemoBlockedPath(path: string): boolean {
  return (
    path === "/api/traces" ||
    path.startsWith("/api/traces/") ||
    path === "/api/diff" ||
    path === "/api/replay" ||
    path === "/api/v1/ingest" ||
    path === "/v1/traces"
  );
}

function replayDescriptor(providerId: string): { provider: string; mock: boolean; label: string } {
  if (providerId === "openai") {
    return {
      provider: "openai",
      mock: false,
      label: "Paid OpenAI replay. Model step only; tools are not rerun.",
    };
  }
  if (providerId === "anthropic") {
    return {
      provider: "anthropic",
      mock: false,
      label: "Paid Anthropic replay. Model step only; tools are not rerun.",
    };
  }
  return { provider: "mock", mock: true, label: MOCK_REPLAY_LABEL };
}

function selectedProvider(deps: AppDependencies, mock: CompletionProvider): CompletionProvider {
  if (deps.config.demoMode || !deps.config.replayEnabled) return mock;
  const provider = deps.providers[deps.config.replayProviderId];
  if (!provider) throw new HttpError(503, "replay provider is not configured");
  return provider;
}

async function authenticate(request: Request, store: TraceStore): Promise<{ projectId: string }> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/.exec(header);
  const token = match?.[1];
  if (!token || !isApiKeyShape(token)) throw new HttpError(401, "unauthorized");
  const hash = await sha256Hex(token);
  const record = await store.findApiKey(hash);
  if (!record || record.revoked) throw new HttpError(401, "unauthorized");
  return { projectId: record.projectId };
}

class RateLimitError extends HttpError {
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number) {
    super(429, "rate limit exceeded");
    this.retryAfterSec = retryAfterSec;
  }
}

function limit(limiter: MemoryRateLimiter, rule: "read" | "replay" | "ingest", id: string): void {
  const decision = limiter.take(rule, id);
  if (!decision.ok) throw new RateLimitError(decision.retryAfterSec);
}

async function callStore<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isHttpError(error)) throw error;
    console.error(
      JSON.stringify({
        level: "error",
        msg: "store read failed",
        name: error instanceof Error ? error.name : "Error",
      }),
    );
    throw new HttpError(503, "store unavailable");
  }
}

async function readJson(request: Request): Promise<unknown> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json")
    throw new HttpError(415, "content-type must be application/json");
  const bytes = await readLimitedBody(request, LIMITS.maxBodyBytes);
  return parseJson(decodeUtf8(bytes));
}

async function decodeOtlp(contentType: string, bytes: Uint8Array): Promise<unknown> {
  if (contentType === "application/json") return parseJson(decodeUtf8(bytes));
  if (contentType === "application/x-protobuf") {
    throw new HttpError(415, "protobuf OTLP is not accepted; export OTLP/HTTP JSON");
  }
  throw new HttpError(415, "content-type must be application/json");
}

function optionalQuery(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) throw new HttpError(400, "query too long");
  return trimmed;
}

function parseStatus(value: string): "ok" | "error" | "unset" {
  if (value === "ok" || value === "error" || value === "unset") return value;
  throw new HttpError(400, "invalid status");
}

function parseLimit(value: string | undefined): number {
  if (!value) return LIMITS.defaultListLimit;
  if (!/^\d+$/.test(value)) throw new HttpError(400, "invalid limit");
  const parsed = Number(value);
  if (parsed < 1 || parsed > LIMITS.maxListLimit) throw new HttpError(400, "invalid limit");
  return parsed;
}

function suggestMap(detail: TraceDetail): Record<string, string> {
  const output: Record<string, string> = {};
  for (const span of detail.spans) {
    if (span.kind === "llm") output[span.id] = suggestPrompt(span.input);
  }
  return output;
}

function buildDiff(left: TraceDetail, right: TraceDetail) {
  const pairs = alignSpans(left, right);
  return {
    left: left.trace,
    right: right.trace,
    summary: {
      durationDeltaMs: right.trace.durationMs - left.trace.durationMs,
      inputTokenDelta: right.trace.inputTokens - left.trace.inputTokens,
      outputTokenDelta: right.trace.outputTokens - left.trace.outputTokens,
      costDeltaMicroUsd:
        left.trace.costMicroUsd === null || right.trace.costMicroUsd === null
          ? null
          : right.trace.costMicroUsd - left.trace.costMicroUsd,
      statusChanged: left.trace.status !== right.trace.status,
    },
    spans: pairs.map((pair) => ({
      ...pair,
      inputDiff: diffLines(payloadText(pair.left?.input), payloadText(pair.right?.input)),
      outputDiff: diffLines(payloadText(pair.left?.output), payloadText(pair.right?.output)),
    })),
    breakdown: { left: breakdownOf(left.spans), right: breakdownOf(right.spans) },
  };
}

function alignSpans(left: TraceDetail, right: TraceDetail) {
  const rightMatches = matchByKey(right.spans);
  const used = new Set<string>();
  const rows: {
    match: "same" | "changed" | "left-only" | "right-only";
    name: string;
    kind: string;
    left: (typeof left.spans)[number] | null;
    right: (typeof right.spans)[number] | null;
  }[] = [];
  const counts = new Map<string, number>();
  for (const span of left.spans) {
    const key = occurrenceKey(span.kind, span.name, counts);
    const found = rightMatches.get(key);
    if (found) {
      used.add(found.id);
      const changed =
        span.status !== found.status ||
        span.durationMs !== found.durationMs ||
        payloadText(span.output) !== payloadText(found.output) ||
        payloadText(span.input) !== payloadText(found.input);
      rows.push({
        match: changed ? "changed" : "same",
        name: span.name,
        kind: span.kind,
        left: span,
        right: found,
      });
    } else {
      rows.push({ match: "left-only", name: span.name, kind: span.kind, left: span, right: null });
    }
  }
  for (const span of right.spans) {
    if (used.has(span.id)) continue;
    rows.push({ match: "right-only", name: span.name, kind: span.kind, left: null, right: span });
  }
  return rows;
}

function matchByKey(spans: TraceDetail["spans"]): Map<string, TraceDetail["spans"][number]> {
  const counts = new Map<string, number>();
  const output = new Map<string, TraceDetail["spans"][number]>();
  for (const span of spans) output.set(occurrenceKey(span.kind, span.name, counts), span);
  return output;
}

function occurrenceKey(kind: string, name: string, counts: Map<string, number>): string {
  const base = `${kind}:${name}`;
  const next = (counts.get(base) ?? 0) + 1;
  counts.set(base, next);
  return `${base}#${next}`;
}
