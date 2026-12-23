import { describe, expect, it } from "vitest";
import { MOCK_REPLAY_LABEL, sha256Hex } from "@agentscope/core";
import { createApp, DEMO_ONLY_ERROR, resolveDemoMode } from "../src/app.js";
import { MemoryPayloadStore } from "../src/payloads.js";
import { MemoryTraceStore } from "../src/memory-store.js";
import { OpenAIProvider } from "../src/providers.js";
import { MemoryRateLimiter } from "@agentscope/core";
import type { TraceStore } from "../src/sql-store.js";

const TOKEN = `ask_${"a".repeat(40)}`;
const OTHER = `ask_${"b".repeat(40)}`;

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
  await store.insertApiKey({
    id: "key_other",
    projectId: "proj_other",
    projectName: "other",
    name: "other",
    prefix: OTHER.slice(0, 12),
    hash: await sha256Hex(OTHER),
    createdAt: Date.now(),
  });
  const app = createApp({
    store,
    config: {
      demoMode: options?.demoMode ?? false,
      replayEnabled: false,
      replayProviderId: "mock",
      deployedCommit: "local",
    },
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
            note: MOCK_REPLAY_LABEL,
          };
        },
      },
    },
    ...(options?.limiter ? { limiter: options.limiter } : {}),
  });
  return { app, store, hash };
}

function bearer(token = TOKEN): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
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

describe("project scoped api", () => {
  it("requires a project key for reads, diffs, and replay", async () => {
    const { app } = await harness();
    expect((await json(app, "/api/traces")).status).toBe(401);
    expect((await json(app, "/api/traces/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).status).toBe(401);
    expect(
      (
        await json(
          app,
          "/api/diff?left=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&right=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await json(app, "/api/replay", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            spanId: "aaaaaaaaaaaaaaaa",
            prompt: "hello",
          }),
        })
      ).status,
    ).toBe(401);
    const meta = await json(app, "/api/meta");
    expect(meta.status).toBe(200);
    expect(meta.body.deployedCommit).toBe("local");
    expect((meta.body.replay as { label: string }).label).toBe(MOCK_REPLAY_LABEL);
    expect(meta.headers.get("x-frame-options")).toBe("DENY");
  });

  it("hides another project's traces from list, get, diff, and replay", async () => {
    const { app } = await harness();
    expect(
      (
        await json(app, "/api/v1/ingest", {
          method: "POST",
          headers: bearer(TOKEN),
          body: JSON.stringify(
            traceBody("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaa", 10, 4),
          ),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await json(app, "/api/v1/ingest", {
          method: "POST",
          headers: bearer(OTHER),
          body: JSON.stringify(
            traceBody("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "bbbbbbbbbbbbbbbb", 30, 9),
          ),
        })
      ).status,
    ).toBe(200);

    const mine = await json(app, "/api/traces", { headers: bearer(TOKEN) });
    expect(mine.status).toBe(200);
    const ids = (mine.body.traces as { id: string }[]).map((trace) => trace.id);
    expect(ids).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]);

    expect(
      (await json(app, "/api/traces/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", { headers: bearer(TOKEN) }))
        .status,
    ).toBe(404);
    expect(
      (
        await json(
          app,
          "/api/diff?left=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&right=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          { headers: bearer(TOKEN) },
        )
      ).status,
    ).toBe(404);
    const foreignReplay = await json(app, "/api/replay", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify({
        traceId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        spanId: "bbbbbbbbbbbbbbbb",
        prompt: "should not run",
      }),
    });
    expect(foreignReplay.status).toBe(404);

    const own = await json(app, "/api/traces/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", {
      headers: bearer(TOKEN),
    });
    expect(own.status).toBe(200);
    const replay = await json(app, "/api/replay", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify({
        traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        spanId: "aaaaaaaaaaaaaaaa",
        prompt: "edited prompt",
        provider: "openai",
        apiKey: "sk-nope",
      }),
    });
    expect(replay.status).toBe(400);
    const allowed = await json(app, "/api/replay", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify({
        traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        spanId: "aaaaaaaaaaaaaaaa",
        prompt: "edited prompt",
      }),
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body.note).toBe(MOCK_REPLAY_LABEL);
    expect(allowed.body.text).toContain("edited prompt");
  });

  it("diffs two traces that belong to the same project", async () => {
    const { app } = await harness();
    await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify(
        traceBody("cccccccccccccccccccccccccccccccc", "cccccccccccccccc", 10, 4, "run a"),
      ),
    });
    await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify(
        traceBody("dddddddddddddddddddddddddddddddd", "dddddddddddddddd", 30, 9, "run b"),
      ),
    });
    const diff = await json(
      app,
      "/api/diff?left=cccccccccccccccccccccccccccccccc&right=dddddddddddddddddddddddddddddddd",
      { headers: bearer(TOKEN) },
    );
    expect(diff.status).toBe(200);
    expect(diff.body.summary).toMatchObject({ inputTokenDelta: 20, outputTokenDelta: 5 });
  });

  it("does not treat like wildcards as match-all", async () => {
    const { app } = await harness();
    await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: bearer(TOKEN),
      body: JSON.stringify(
        traceBody("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaa", 10, 4, "private run"),
      ),
    });
    const wild = await json(app, "/api/traces?q=%25", { headers: bearer(TOKEN) });
    expect(wild.body.traces).toEqual([]);
    const found = await json(app, "/api/traces?q=private", { headers: bearer(TOKEN) });
    expect((found.body.traces as unknown[]).length).toBe(1);
  });

  it("rate limits authenticated reads", async () => {
    const limiter = new MemoryRateLimiter(
      { read: 2, replay: 5, ingest: 5 },
      60_000,
      () => 1_700_000_000_000,
    );
    const { app } = await harness({ limiter });
    expect((await json(app, "/api/traces", { headers: bearer(TOKEN) })).status).toBe(200);
    expect((await json(app, "/api/traces", { headers: bearer(TOKEN) })).status).toBe(200);
    const blocked = await json(app, "/api/traces", { headers: bearer(TOKEN) });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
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
          headers: bearer(TOKEN),
          body: JSON.stringify(
            traceBody("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaa", 10, 4),
          ),
        })
      ).status,
    ).toBe(401);
  });

  it("rejects oversized declared bodies and protobuf otlp", async () => {
    const { app } = await harness();
    const big = await json(app, "/api/v1/ingest", {
      method: "POST",
      headers: { ...bearer(TOKEN), "content-length": "5000000" },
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

  it("ingests otlp json only into the authenticated project", async () => {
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
                    traceId: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
                    spanId: "eeeeeeeeeeeeeeee",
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
    const visible = await json(app, "/api/traces/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", {
      headers: bearer(TOKEN),
    });
    expect(visible.status).toBe(200);
    expect((visible.body.trace as { inputTokens: number }).inputTokens).toBe(4);
    expect(
      (await json(app, "/api/traces/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", { headers: bearer(OTHER) }))
        .status,
    ).toBe(404);
  });

  it("returns 503 when the store fails and does not substitute another project's traces", async () => {
    const store = new MemoryTraceStore(new MemoryPayloadStore());
    const { app } = await harness({ store });
    store.list = async () => {
      throw new Error("d1 down");
    };
    const response = await json(app, "/api/traces", { headers: bearer(TOKEN) });
    expect(response.status).toBe(503);
    expect(response.body.error).toBe("store unavailable");
  });
});

describe("demo exhibit boundary", () => {
  it("fails closed when mode is missing", () => {
    expect(resolveDemoMode(undefined)).toBe(true);
    expect(resolveDemoMode(null)).toBe(true);
    expect(resolveDemoMode("")).toBe(true);
    expect(resolveDemoMode("true")).toBe(true);
    expect(resolveDemoMode("false")).toBe(false);
  });

  it("rejects project handlers before store, credentials, or provider", async () => {
    const counts = { findApiKey: 0, list: 0, get: 0, ingest: 0, complete: 0 };
    const inner = new MemoryTraceStore(new MemoryPayloadStore());
    const store = countStore(inner, counts);
    const app = createApp({
      store,
      config: {
        demoMode: resolveDemoMode(undefined),
        replayEnabled: true,
        replayProviderId: "openai",
        deployedCommit: "local",
      },
      providers: {
        mock: {
          id: "mock",
          async complete(request) {
            counts.complete += 1;
            return {
              provider: "mock",
              model: request.model,
              text: `mock:${request.prompt}`,
              inputTokens: 1,
              outputTokens: 1,
              mock: true,
              note: MOCK_REPLAY_LABEL,
            };
          },
        },
        openai: {
          id: "openai",
          async complete(request) {
            counts.complete += 1;
            return {
              provider: "openai",
              model: request.model,
              text: "live",
              inputTokens: 1,
              outputTokens: 1,
              mock: false,
              note: "live",
            };
          },
        },
      },
    });

    const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
    const blocked = [
      await json(app, "/api/traces", { headers: auth }),
      await json(app, "/api/traces/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", { headers: auth }),
      await json(
        app,
        "/api/diff?left=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&right=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        { headers: auth },
      ),
      await json(app, "/api/replay", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          spanId: "aaaaaaaaaaaaaaaa",
          prompt: "hello",
        }),
      }),
      await json(app, "/api/v1/ingest", {
        method: "POST",
        headers: auth,
        body: JSON.stringify(
          traceBody("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaa", 10, 4),
        ),
      }),
      await json(app, "/v1/traces", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ resourceSpans: [] }),
      }),
    ];
    for (const response of blocked) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: DEMO_ONLY_ERROR });
    }
    expect(counts).toEqual({ findApiKey: 0, list: 0, get: 0, ingest: 0, complete: 0 });

    const health = await json(app, "/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });
    const meta = await json(app, "/api/meta");
    expect(meta.status).toBe(200);
    expect(meta.body.demoMode).toBe(true);
    expect(meta.body.dataSource).toBe("synthetic");
    expect(meta.body.replay).toMatchObject({
      provider: "mock",
      mock: true,
      label: MOCK_REPLAY_LABEL,
    });
    expect(counts.findApiKey).toBe(0);
    expect(counts.complete).toBe(0);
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

function countStore(
  store: MemoryTraceStore,
  counts: { findApiKey: number; list: number; get: number; ingest: number },
): TraceStore {
  return {
    findApiKey: async (hash) => {
      counts.findApiKey += 1;
      return store.findApiKey(hash);
    },
    insertApiKey: (input) => store.insertApiKey(input),
    revokeApiKey: (hash, revokedAt) => store.revokeApiKey(hash, revokedAt),
    ensureDemo: () => store.ensureDemo(),
    ingest: async (projectId, traces, demo) => {
      counts.ingest += 1;
      return store.ingest(projectId, traces, demo);
    },
    list: async (query) => {
      counts.list += 1;
      return store.list(query);
    },
    get: async (id, projectId) => {
      counts.get += 1;
      return store.get(id, projectId);
    },
  };
}

function traceBody(
  traceId: string,
  spanId: string,
  inputTokens: number,
  outputTokens: number,
  name = "private run",
) {
  const start = Date.UTC(2026, 11, 10, 0, 0, 0);
  return {
    traces: [
      {
        traceId,
        name,
        serviceName: "unit",
        agentName: "unit-agent",
        spans: [
          {
            spanId,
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
            inputTokens,
            outputTokens,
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
