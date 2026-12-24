import { afterEach, describe, expect, it } from "vitest";
import { MOCK_REPLAY_LABEL, sha256Hex } from "@agentscope/core";
import { createApp } from "../src/app.js";
import { MemoryPayloadStore } from "../src/payloads.js";
import { MemoryTraceStore } from "../src/memory-store.js";
import { AnthropicProvider, OpenAIProvider } from "../src/providers.js";

const TOKEN = `ask_${"c".repeat(40)}`;

function strictInterceptedFetch(calls: string[]): typeof fetch {
  const intercepted = function (this: unknown, input: RequestInfo | URL, _init?: RequestInit) {
    if (this !== globalThis && this !== undefined) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    const url = String(input);
    calls.push(url);
    if (url.includes("openai.com") || url.includes("anthropic.com")) {
      if (url.includes("openai.com")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              model: "gpt-4o-mini",
              choices: [{ message: { content: "openai-intercepted" } }],
              usage: { prompt_tokens: 2, completion_tokens: 1 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            model: "claude-3-5-haiku-latest",
            content: [{ type: "text", text: "anthropic-intercepted" }],
            usage: { input_tokens: 2, output_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    throw new Error(`unexpected provider url ${url}`);
  };
  return intercepted as typeof fetch;
}

describe("configured replay providers", () => {
  const original = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = original;
  });

  it("binds default fetch so OpenAI and Anthropic replay succeed against intercepts", async () => {
    const calls: string[] = [];
    globalThis.fetch = strictInterceptedFetch(calls);
    const openai = new OpenAIProvider("sk-synthetic-openai");
    const anthropic = new AnthropicProvider("sk-synthetic-anthropic");
    const openaiResult = await openai.complete({ model: "gpt-4o-mini", prompt: "hello" });
    const anthropicResult = await anthropic.complete({
      model: "claude-3-5-haiku-latest",
      prompt: "hello",
    });
    expect(calls).toEqual([
      "https://api.openai.com/v1/chat/completions",
      "https://api.anthropic.com/v1/messages",
    ]);
    expect(openaiResult.mock).toBe(false);
    expect(anthropicResult.mock).toBe(false);
    expect(openaiResult.text).toBe("openai-intercepted");
    expect(anthropicResult.text).toBe("anthropic-intercepted");
    expect(openaiResult.note).not.toMatch(/mock/i);
    expect(anthropicResult.note).not.toMatch(/mock/i);
    expect(openaiResult.note).not.toBe(MOCK_REPLAY_LABEL);
    expect(anthropicResult.note).not.toBe(MOCK_REPLAY_LABEL);
  });

  it("labels configured replay as a paid provider instead of mock", async () => {
    const store = new MemoryTraceStore(new MemoryPayloadStore());
    await store.insertApiKey({
      id: "key_paid",
      projectId: "proj_paid",
      projectName: "paid",
      name: "paid",
      prefix: TOKEN.slice(0, 12),
      hash: await sha256Hex(TOKEN),
      createdAt: 1,
    });
    const app = createApp({
      store,
      config: {
        demoMode: false,
        replayEnabled: true,
        replayProviderId: "openai",
        deployedCommit: "local",
      },
      providers: {
        mock: {
          id: "mock",
          async complete(request) {
            return {
              provider: "mock",
              model: request.model,
              text: "mock",
              inputTokens: 1,
              outputTokens: 1,
              mock: true,
              note: MOCK_REPLAY_LABEL,
            };
          },
        },
        openai: new OpenAIProvider("sk-synthetic-openai", async () => {
          return new Response(
            JSON.stringify({
              model: "gpt-4o-mini",
              choices: [{ message: { content: "paid" } }],
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }),
      },
    });
    const meta = await app.request("/api/meta");
    const body = (await meta.json()) as {
      replay: { provider: string; mock: boolean; label: string };
    };
    expect(body.replay.provider).toBe("openai");
    expect(body.replay.mock).toBe(false);
    expect(body.replay.label).not.toBe(MOCK_REPLAY_LABEL);
    expect(body.replay.label.toLowerCase()).toMatch(/paid|openai|provider/);
    expect(body.replay.label.toLowerCase()).not.toMatch(/^mock/);
  });
});
