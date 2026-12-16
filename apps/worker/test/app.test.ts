import { describe, expect, it } from "vitest";
import { demoTraces, MemoryRateLimiter, sha256Hex } from "@agentscope/core";
import { createApp } from "../src/app.js";
import { MemoryPayloadStore } from "../src/payloads.js";
import { MemoryTraceStore } from "../src/memory-store.js";
import { OpenAIProvider } from "../src/providers.js";

const TOKEN = `ask_${"a".repeat(40)}`;

async function harness(options?: {
  demoMode?: boolean;
  limiter?: MemoryRateLimiter;
  store?: MemoryTraceStore;
}) {
  const store = options?.store ?? new MemoryTraceStore(new MemoryPayloadStore());
  const hash = await sha256Hex(TOKEN);
  await store.insertApiKey({
    id: "key_test",
    projectId: "proj_unit",
    projectName: "unit",
    name: "unit",
    prefix: TOKEN.slice(0, 12),
    hash,
    createdAt: Date.now(),
  });
  const app = createApp({
    store,
    fallback: store,
    config: { demoMode: options?.demoMode ?? true, replayEnabled: false, replayProviderId: "mock" },
    providers: {
      mock: {
        id: "mock",
        async complete(request) {
          return {
            provider: "mock",
            model: request.model,
            text: `mock:${request.prompt}`,
            inputTokens: 1,
            outputTokens: 1,
            mock: true,
            note: "Mock provider. No external model was called.",
          };
        },
      },
    },
    ...(options?.limiter ? { limiter: options.limiter } : {}),
  });
  return { app, store, hash };
}

async function json(app: ReturnType<typeof createApp>, path: string, init?: RequestInit) {
  const response = await app.request(path, init);
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

describe("public demo api", () => {
  it("lists only demo traces and hides ingested project data", async () => {
    const { app } = await harness();
    const listed = await json(app, "/api/traces");
    expect(listed.status).toBe(200);
    const traces = listed.body.traces as { id: string; demo: boolean }[];
    expect(traces.length).toBe(demoTraces().length);
    expect(traces.every((trace) => trace.demo)).toBe(true);
    expect(listed.headers.get("x-frame-options")).toBe("DENY");
    expect(listed.headers.get("content-security-policy")).toContain("default-src 'self'");

    const ingested = await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(privateTrace()),
    });
    expect(ingested.status).toBe(200);
    const again = await json(app, "/api/traces");
    expect(
      (again.body.traces as { id: string }[]).some(
        (trace) => trace.id === "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ),
    ).toBe(false);
    const hidden = await json(app, "/api/traces/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(hidden.status).toBe(404);
  });

  it("rejects ingest without a key, with a revoked key, and without json", async () => {
    const { app, store, hash } = await harness();
    expect(
      (
        await json(app, "/api/v1/ingest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await json(app, "/api/v1/ingest", {
          method: "POST",
          headers: { authorization: "Bearer nope", "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401);
    await store.revokeApiKey(hash, Date.now());
    expect(
      (
        await json(app, "/api/v1/ingest", {
          method: "POST",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify(privateTrace()),
        })
      ).status,
    ).toBe(401);
  });

  it("replays an llm step with the mock provider and ignores provider override fields", async () => {
    const { app } = await harness();
    const replay = await json(app, "/api/replay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        traceId: "33333333333333333333333333333333",
        spanId: "3333333333333332",
        prompt: "Explain line L2, but mention the fictional policy.",
      }),
    });
    expect(replay.status).toBe(200);
    expect(replay.body.mock).toBe(true);
    expect(replay.body.text).toContain("Explain line L2");
    const rejected = await json(app, "/api/replay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        traceId: "33333333333333333333333333333333",
        spanId: "3333333333333332",
        prompt: "x",
        provider: "openai",
        apiKey: "sk-nope",
      }),
    });
    expect(rejected.status).toBe(400);
  });

  it("diffs the two invoice examples", async () => {
    const { app } = await harness();
    const diff = await json(
      app,
      "/api/diff?left=33333333333333333333333333333333&right=44444444444444444444444444444444",
    );
    expect(diff.status).toBe(200);
    expect(diff.body.summary).toMatchObject({ inputTokenDelta: 180, outputTokenDelta: 80 });
  });

  it("does not treat like wildcards as match-all", async () => {
    const { app } = await harness();
    const all = await json(app, "/api/traces");
    const wild = await json(app, "/api/traces?q=%25");
    expect((all.body.traces as unknown[]).length).toBeGreaterThan(0);
    expect(wild.body.traces).toEqual([]);
  });

  it("rate limits public reads", async () => {
    const limiter = new MemoryRateLimiter(
      { read: 2, replay: 5, ingest: 5 },
      60_000,
      () => 1_700_000_000_000,
    );
    const { app } = await harness({ limiter });
    expect((await json(app, "/api/traces")).status).toBe(200);
    expect((await json(app, "/api/traces")).status).toBe(200);
    const blocked = await json(app, "/api/traces");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
  });

  it("rejects oversized declared bodies and protobuf otlp", async () => {
    const { app } = await harness();
    const big = await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
        "content-length": "5000000",
      },
      body: "{}",
    });
    expect(big.status).toBe(413);
    const proto = await json(app, "/v1/traces", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/x-protobuf" },
      body: "nope",
    });
    expect(proto.status).toBe(415);
  });

  it("ingests otlp json for the authenticated project", async () => {
    const { app } = await harness({ demoMode: false });
    const start = BigInt(Date.UTC(2026, 11, 10)) * 1_000_000n;
    const response = await json(app, "/v1/traces", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: { attributes: [{ key: "service.name", value: { stringValue: "unit" } }] },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                    spanId: "bbbbbbbbbbbbbbbb",
                    name: "chat",
                    startTimeUnixNano: start.toString(),
                    endTimeUnixNano: (start + 1_000_000_000n).toString(),
                    status: { code: 1 },
                    attributes: [
                      { key: "gen_ai.operation.name", value: { stringValue: "chat" } },
                      { key: "gen_ai.request.model", value: { stringValue: "gpt-4o-mini" } },
                      { key: "gen_ai.usage.input_tokens", value: { intValue: "4" } },
                      { key: "gen_ai.usage.output_tokens", value: { intValue: "2" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    expect(response.status).toBe(200);
    const visible = await json(app, "/api/traces/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    expect(visible.status).toBe(200);
    expect((visible.body.trace as { inputTokens: number }).inputTokens).toBe(4);
  });

  it("falls back to embedded demo traces when the primary store throws", async () => {
    const primary = new MemoryTraceStore(new MemoryPayloadStore());
    primary.ensureDemo = async () => {
      throw new Error("d1 down");
    };
    const fallback = new MemoryTraceStore(new MemoryPayloadStore());
    const app = createApp({
      store: primary,
      fallback,
      config: { demoMode: true, replayEnabled: false, replayProviderId: "mock" },
      providers: {},
    });
    const response = await json(app, "/api/traces");
    expect(response.status).toBe(200);
    expect(response.body.dataSource).toBe("embedded");
    expect((response.body.traces as unknown[]).length).toBe(demoTraces().length);
  });
});

describe("openai replay provider", () => {
  it("posts only to the official chat completions url", async () => {
    const calls: string[] = [];
    const provider = new OpenAIProvider("sk-test", async (input) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          model: "gpt-4o-mini",
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 3, completion_tokens: 1 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const result = await provider.complete({ model: "gpt-4o-mini", prompt: "hi" });
    expect(calls).toEqual(["https://api.openai.com/v1/chat/completions"]);
    expect(result.text).toBe("ok");
    expect(result.mock).toBe(false);
  });
});

function privateTrace() {
  const start = Date.UTC(2026, 11, 10, 0, 0, 0);
  return {
    traces: [
      {
        traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        name: "private run",
        serviceName: "unit",
        agentName: "unit-agent",
        spans: [
          {
            spanId: "aaaaaaaaaaaaaaaa",
            parentSpanId: null,
            name: "chat",
            kind: "llm",
            operation: "chat",
            status: "ok",
            provider: "openai",
            requestModel: "gpt-4o-mini",
            responseModel: "gpt-4o-mini",
            startedAt: start,
            endedAt: start + 100,
            inputTokens: 10,
            outputTokens: 5,
            finishReasons: ["stop"],
            attributes: {},
            input: { messages: [{ role: "user", content: "private" }] },
            output: { messages: [{ role: "assistant", content: "hidden" }] },
          },
        ],
      },
    ],
  };
}
