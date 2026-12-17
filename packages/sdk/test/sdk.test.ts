import { describe, expect, it } from "vitest";
import { parseNativeIngest } from "@agentscope/core";
import { AgentScope, instrumentAnthropic, instrumentOpenAI } from "../src/index.js";
import { draftReply } from "../examples/support-agent.js";

function scopeWith(
  capture: (body: unknown, authorization: string | null) => Response | Promise<Response>,
) {
  return new AgentScope({
    endpoint: "https://ingest.example",
    apiKey: `ask_${"b".repeat(40)}`,
    serviceName: "example-support",
    fetch: async (input, init) => {
      expect(String(input)).toBe("https://ingest.example/api/v1/ingest");
      return capture(
        JSON.parse(String(init?.body)),
        new Headers(init?.headers).get("authorization"),
      );
    },
  });
}

describe("sdk", () => {
  it("exports a nested openai chat span and keeps the api key out of the body", async () => {
    let body: { traces: { spans: Record<string, unknown>[] }[] } | undefined;
    const scope = scopeWith((payload, authorization) => {
      expect(authorization).toBe(`Bearer ask_${"b".repeat(40)}`);
      body = payload as typeof body;
      return new Response("{}", { status: 200 });
    });
    const text = await draftReply(
      {
        chat: {
          completions: {
            async create() {
              return {
                id: "chatcmpl-example",
                model: "gpt-4o-mini-2024-07-18",
                choices: [{ finish_reason: "stop", message: { content: "replacement shipped" } }],
                usage: {
                  prompt_tokens: 42,
                  completion_tokens: 7,
                  prompt_tokens_details: { cached_tokens: 3 },
                },
              };
            },
          },
        },
      },
      scope,
    );
    expect(text).toBe("replacement shipped");
    expect(JSON.stringify(body)).not.toContain("ask_");
    expect(JSON.stringify(body)).not.toContain("Order 1042");
    expect(JSON.stringify(body)).not.toContain("replacement shipped");
    const chat = body?.traces[0]?.spans.find((span) => span.kind === "llm");
    expect(chat).toMatchObject({
      provider: "openai",
      operation: "chat",
      requestModel: "gpt-4o-mini",
      responseModel: "gpt-4o-mini-2024-07-18",
      inputTokens: 42,
      outputTokens: 7,
      cacheReadTokens: 3,
      status: "ok",
    });
    const parsed = parseNativeIngest(body, Date.now() + 60_000);
    expect(parsed[0]?.agentName).toBe("support-triage");
  });

  it("omits prompt and completion text when capture is disabled", async () => {
    let llm: Record<string, unknown> | undefined;
    const scope = scopeWith((payload) => {
      const traces = payload as { traces: { spans: Record<string, unknown>[] }[] };
      llm = traces.traces[0]?.spans.find((span) => span.kind === "llm");
      return new Response("{}", { status: 200 });
    });
    const trace = scope.trace("anthropic");
    const client = instrumentAnthropic(
      {
        messages: {
          async create(_body: Record<string, unknown>) {
            return {
              id: "msg_example",
              model: "claude-haiku-4-5",
              stop_reason: "end_turn",
              content: [{ type: "text", text: "hidden completion" }],
              usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 1 },
            };
          },
        },
      },
      { parent: trace, captureContent: false },
    );
    await client.messages.create({
      model: "claude-haiku-4-5",
      messages: [{ role: "user", content: "secret prompt" }],
    });
    await trace.end();
    expect(llm?.input).toBeUndefined();
    expect(llm?.output).toBeUndefined();
    expect(JSON.stringify(llm)).not.toContain("secret prompt");
    expect(JSON.stringify(llm)).not.toContain("hidden completion");
    expect(llm).toMatchObject({
      inputTokens: 5,
      outputTokens: 2,
      cacheReadTokens: 1,
      provider: "anthropic",
    });
  });

  it("marks the span failed when the call throws and surfaces the ingest status", async () => {
    let status: unknown;
    const scope = scopeWith((payload) => {
      const traces = payload as {
        traces: { spans: { status?: string; errorMessage?: string }[] }[];
      };
      status = traces.traces[0]?.spans[0]?.status;
      expect(traces.traces[0]?.spans[0]?.errorMessage).toContain("provider down");
      return new Response("no", { status: 400 });
    });
    const trace = scope.trace("boom");
    const client = instrumentOpenAI(
      {
        chat: {
          completions: {
            async create(_body: Record<string, unknown>) {
              throw new Error("provider down");
            },
          },
        },
      },
      { parent: trace },
    );
    await expect(
      client.chat.completions.create({ model: "gpt-4o-mini", messages: [] }),
    ).rejects.toThrow("provider down");
    await expect(trace.end()).rejects.toThrow(/ingest failed \(400\)/);
    expect(status).toBe("error");
  });

  it("records usage from the final streamed chunk", async () => {
    let usage: Record<string, unknown> | undefined;
    const scope = scopeWith((payload) => {
      const traces = payload as { traces: { spans: Record<string, unknown>[] }[] };
      usage = traces.traces[0]?.spans[0];
      return new Response("{}", { status: 200 });
    });
    const trace = scope.trace("stream");
    const client = instrumentOpenAI(
      {
        chat: {
          completions: {
            async create(_body: Record<string, unknown>) {
              return {
                async *[Symbol.asyncIterator]() {
                  yield { model: "gpt-4o-mini", choices: [{ finish_reason: null }] };
                  yield { usage: { prompt_tokens: 3, completion_tokens: 4 } };
                },
              };
            },
          },
        },
      },
      { parent: trace },
    );
    const stream = (await client.chat.completions.create({
      model: "gpt-4o-mini",
      stream: true,
      messages: [],
    })) as AsyncIterable<unknown>;
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(chunks).toHaveLength(2);
    await trace.end();
    expect(usage).toMatchObject({ inputTokens: 3, outputTokens: 4, status: "ok" });
    expect(usage?.attributes).toMatchObject({ "gen_ai.request.stream": true });
  });
});
