import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { estimateCost, lookupModelPrice } from "../src/cost.js";
import { demoTraces, MOCK_REPLAY_LABEL, syntheticFixtureReport } from "../src/demo.js";
import { MockProvider } from "../src/replay.js";
import { prepareTrace } from "../src/prepare.js";
import { diffLines, suggestPrompt } from "../src/diff.js";
import { parseNativeIngest } from "../src/native.js";
import { parseOtlpJson, unixNanoToMs } from "../src/otlp.js";
import { mockCompletion, parseReplayCommand } from "../src/replay.js";
import { redact } from "../src/redact.js";
import { MemoryRateLimiter } from "../src/rate-limit.js";
import { sha256Hex, timingSafeEqual } from "../src/ids.js";
import { HttpError } from "../src/errors.js";

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

describe("cost estimates", () => {
  it("prices gpt-4o-mini from the published list rate", () => {
    const cost = estimateCost({ model: "gpt-4o-mini", inputTokens: 800, outputTokens: 120 });
    expect(cost.priced).toBe(true);
    expect(cost.microUsd).toBe(192);
  });

  it("matches dated snapshots to the longest model id", () => {
    expect(lookupModelPrice("gpt-4o-mini-2024-07-18")?.id).toBe("gpt-4o-mini");
    const cost = estimateCost({
      model: "gpt-4o-mini-2024-07-18",
      inputTokens: 1000,
      outputTokens: 0,
    });
    expect(cost.microUsd).toBe(150);
  });

  it("discounts cache reads when the table has a cache price", () => {
    const cost = estimateCost({
      model: "claude-haiku-4-5",
      inputTokens: 900,
      outputTokens: 220,
      cacheReadTokens: 100,
    });
    expect(cost.microUsd).toBe(1910);
  });

  it("uses the long-context haiku rate above 100k input tokens", () => {
    const small = estimateCost({
      model: "claude-haiku-5-5",
      inputTokens: 100_000,
      outputTokens: 0,
    });
    const large = estimateCost({
      model: "claude-haiku-5-5",
      inputTokens: 100_001,
      outputTokens: 0,
    });
    expect(small.microUsd).toBe(10_000);
    expect(large.microUsd).toBe(50_001);
  });

  it("leaves unknown models unpriced", () => {
    const cost = estimateCost({ model: "some-private-model", inputTokens: 10, outputTokens: 10 });
    expect(cost.priced).toBe(false);
    expect(cost.microUsd).toBeNull();
  });
});

describe("synthetic trace", () => {
  it("is the only checked-in public trace and shows the divergence", () => {
    expect(demoTraces()).toHaveLength(1);
    const prepared = prepareTrace(demoTraces()[0]!);
    expect(prepared.summary).toMatchObject({
      id: "d17e0000d17e0000d17e0000d17e0000",
      name: "Synthetic: delayed retry overwrote newer state",
      status: "error",
      costMicroUsd: 84,
      costComplete: true,
      inputTokens: 280,
      outputTokens: 70,
    });
    const diverged = demoTraces()[0]?.spans.find(
      (span) => span.attributes["agentscope.diverged"] === true,
    );
    expect(diverged?.toolName).toBe("force_write");
    expect(diverged?.errorMessage).toContain("write_if_version");
  });

  it("prints a stable fixture report", () => {
    const report = syntheticFixtureReport();
    expect(report).toBe(
      [
        "traceId: d17e0000d17e0000d17e0000d17e0000",
        "name: Synthetic: delayed retry overwrote newer state",
        "status: error",
        "diverged: force_write",
        "planned: write_if_version",
        "spans: 5",
        "path: /traces/d17e0000d17e0000d17e0000d17e0000",
        "",
      ].join("\n"),
    );
    expect(readFileSync("README.md", "utf8")).toContain(report.trimEnd());
    const printed = spawnSync("node", ["scripts/fixture.mjs"], { encoding: "utf8" });
    expect(printed.status).toBe(0);
    expect(printed.stdout).toBe(report);
  });
});

describe("native ingest", () => {
  it("rejects unknown fields such as a client-supplied demo flag", () => {
    expect(() =>
      parseNativeIngest(
        {
          demo: true,
          traces: [
            {
              traceId: "abc",
              name: "x",
              spans: [],
            },
          ],
        },
        NOW,
      ),
    ).toThrow(HttpError);
  });

  it("accepts a bounded llm span and redacts secret attribute keys", () => {
    const traces = parseNativeIngest(
      {
        traces: [
          {
            traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            name: "unit",
            spans: [
              {
                spanId: "bbbbbbbbbbbbbbbb",
                name: "chat",
                kind: "llm",
                startedAt: NOW - 1000,
                endedAt: NOW - 500,
                requestModel: "gpt-4o-mini",
                inputTokens: 10,
                outputTokens: 4,
                attributes: { api_key: "ask_should_not_survive", temperature: 0.2 },
                input: { messages: [{ role: "user", content: "hello" }] },
              },
            ],
          },
        ],
      },
      NOW,
    );
    expect(traces[0]?.spans[0]?.attributes.api_key).toBe("[redacted]");
    expect(traces[0]?.spans[0]?.operation).toBe("chat");
  });

  it("rejects a span that ends before it starts", () => {
    expect(() =>
      parseNativeIngest(
        {
          traces: [
            {
              traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              name: "unit",
              spans: [
                {
                  spanId: "bbbbbbbbbbbbbbbb",
                  name: "chat",
                  kind: "llm",
                  startedAt: NOW,
                  endedAt: NOW - 1,
                },
              ],
            },
          ],
        },
        NOW,
      ),
    ).toThrow(/end is before start/);
  });
});

describe("otlp json", () => {
  it("maps gen_ai attributes onto a normalized span", () => {
    const start = BigInt(NOW - 2_000) * 1_000_000n;
    const end = BigInt(NOW - 1_000) * 1_000_000n;
    const result = parseOtlpJson(
      {
        resourceSpans: [
          {
            resource: {
              attributes: [{ key: "service.name", value: { stringValue: "example-support" } }],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: "cccccccccccccccccccccccccccccccc",
                    spanId: "dddddddddddddddd",
                    name: "chat gpt-4o-mini",
                    startTimeUnixNano: start.toString(),
                    endTimeUnixNano: end.toString(),
                    status: { code: 1 },
                    attributes: [
                      { key: "gen_ai.operation.name", value: { stringValue: "chat" } },
                      { key: "gen_ai.provider.name", value: { stringValue: "openai" } },
                      { key: "gen_ai.request.model", value: { stringValue: "gpt-4o-mini" } },
                      { key: "gen_ai.usage.input_tokens", value: { intValue: "20" } },
                      { key: "gen_ai.usage.output_tokens", value: { intValue: 8 } },
                      { key: "gen_ai.input.messages", value: { stringValue: "hello" } },
                      { key: "gen_ai.agent.name", value: { stringValue: "support-triage" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      NOW,
    );
    const span = result.traces[0]?.spans[0];
    expect(result.traces[0]?.serviceName).toBe("example-support");
    expect(result.traces[0]?.name).toBe("support-triage");
    expect(span).toMatchObject({
      kind: "llm",
      operation: "chat",
      provider: "openai",
      requestModel: "gpt-4o-mini",
      inputTokens: 20,
      outputTokens: 8,
      status: "ok",
      input: "hello",
    });
    expect(span?.attributes["gen_ai.input.messages"]).toBeUndefined();
  });

  it("converts unix nanos without losing integer precision", () => {
    expect(unixNanoToMs("1760000000123000000")).toBe(1760000000123);
  });

  it("rejects a payload with no valid spans", () => {
    expect(() =>
      parseOtlpJson({ resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: "nope" }] }] }] }, NOW),
    ).toThrow(HttpError);
  });
});

describe("diff, replay, redact, limiter", () => {
  it("diffs changed lines and keeps unchanged ones", () => {
    const diff = diffLines("alpha\nbeta", "alpha\ngamma");
    expect(diff.lines.map((line) => `${line.type}:${line.text}`)).toEqual([
      "same:alpha",
      "remove:beta",
      "add:gamma",
    ]);
  });

  it("suggests the last user message as the replay prompt", () => {
    expect(
      suggestPrompt({
        messages: [
          { role: "system", content: "rules" },
          { role: "user", content: "Order 1042 arrived damaged." },
        ],
      }),
    ).toBe("Order 1042 arrived damaged.");
  });

  it("builds a deterministic mock completion", async () => {
    const text = mockCompletion({ model: "gpt-4o-mini", prompt: "edited" });
    expect(text).toContain("[mock:gpt-4o-mini]");
    expect(text).toContain("edited");
    expect(text).toContain("No external model was called");
    const result = await new MockProvider().complete({ model: "gpt-4o-mini", prompt: "edited" });
    expect(result.note).toBe(MOCK_REPLAY_LABEL);
  });

  it("rejects replay bodies that try to pass a provider or key", () => {
    expect(() =>
      parseReplayCommand({ traceId: "a", spanId: "b", prompt: "x", provider: "openai" }),
    ).toThrow(HttpError);
  });

  it("redacts nested secrets and skips prototype keys", () => {
    const value = redact({
      nested: { apiKey: "secret", ok: true },
      token: "ask_" + "a".repeat(20),
    });
    expect(value).toMatchObject({
      nested: { apiKey: "[redacted]", ok: true },
      token: "[redacted]",
    });
    const proto = redact(JSON.parse('{"__proto__":{"polluted":true},"name":"ok"}') as unknown);
    expect(proto).toEqual({ name: "ok" });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("rate limits inside a window and resets on the next one", () => {
    let now = 1_000_000;
    const limiter = new MemoryRateLimiter({ read: 2 }, 60_000, () => now);
    expect(limiter.take("read", "1.2.3.4").ok).toBe(true);
    expect(limiter.take("read", "1.2.3.4").ok).toBe(true);
    const blocked = limiter.take("read", "1.2.3.4");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterSec).toBeGreaterThan(0);
    now += 60_000;
    expect(limiter.take("read", "1.2.3.4").ok).toBe(true);
  });

  it("compares equal hashes and rejects different lengths", async () => {
    const hash = await sha256Hex("ask_example");
    expect(timingSafeEqual(hash, hash)).toBe(true);
    expect(timingSafeEqual(hash, hash.slice(0, -1))).toBe(false);
    expect(timingSafeEqual(hash, `${hash.slice(0, -1)}0`)).toBe(false);
  });
});
