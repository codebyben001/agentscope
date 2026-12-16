import type { NormalizedTrace } from "./model.js";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 1, 15, 0, 0);

function span(
  partial: Omit<
    NormalizedTrace["spans"][number],
    "finishReasons" | "attributes" | "input" | "output"
  > & {
    finishReasons?: string[];
    attributes?: Record<string, unknown>;
    input?: unknown;
    output?: unknown;
  },
): NormalizedTrace["spans"][number] {
  return {
    ...partial,
    finishReasons: partial.finishReasons ?? [],
    attributes: partial.attributes ?? {},
    input: partial.input ?? null,
    output: partial.output ?? null,
  };
}

export function demoTraces(): NormalizedTrace[] {
  return [supportTrace(), researchTrace(), invoiceTrace("a"), invoiceTrace("b")];
}

const reservedDemoTraceIds = new Set(demoTraces().map((trace) => trace.traceId));

export function isReservedDemoTraceId(traceId: string): boolean {
  return reservedDemoTraceIds.has(traceId);
}

function supportTrace(): NormalizedTrace {
  const t = START;
  return {
    traceId: "11111111111111111111111111111111",
    name: "Example: support triage",
    serviceName: "example-support",
    agentName: "support-triage",
    conversationId: "conv_example_support",
    spans: [
      span({
        spanId: "1111111111111111",
        parentSpanId: null,
        name: "invoke_agent support-triage",
        kind: "agent",
        operation: "invoke_agent",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t,
        endedAt: t + 1800,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: "support-triage",
        errorMessage: null,
        attributes: { "gen_ai.agent.name": "support-triage", "agentscope.demo": true },
        input: { goal: "Reply to a damaged-order email. Fictional example." },
      }),
      span({
        spanId: "1111111111111112",
        parentSpanId: "1111111111111111",
        name: "retrieval help-center",
        kind: "retrieval",
        operation: "retrieval",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t + 40,
        endedAt: t + 280,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: { "gen_ai.data_source.id": "help-center-example", "gen_ai.retrieval.top_k": 3 },
        input: { query: "replacement policy for damaged items" },
        output: {
          documents: [
            { id: "doc_damage", score: 0.91, title: "Damaged item replacements" },
            { id: "doc_window", score: 0.74, title: "30-day replacement window" },
          ],
        },
      }),
      span({
        spanId: "1111111111111113",
        parentSpanId: "1111111111111111",
        name: "execute_tool lookup_order",
        kind: "tool",
        operation: "execute_tool",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t + 300,
        endedAt: t + 690,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: "lookup_order",
        agentName: null,
        errorMessage: null,
        attributes: { "gen_ai.tool.name": "lookup_order", "gen_ai.tool.type": "function" },
        input: { orderId: "1042" },
        output: { orderId: "1042", sku: "mug-example", status: "delivered", fictional: true },
      }),
      span({
        spanId: "1111111111111114",
        parentSpanId: "1111111111111111",
        name: "chat gpt-4o-mini",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: "gpt-4o-mini",
        startedAt: t + 720,
        endedAt: t + 1680,
        inputTokens: 800,
        outputTokens: 120,
        cacheReadTokens: 0,
        reasoningTokens: null,
        finishReasons: ["stop"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: {
          "gen_ai.provider.name": "openai",
          "gen_ai.request.model": "gpt-4o-mini",
          "gen_ai.request.temperature": 0.2,
        },
        input: {
          messages: [
            {
              role: "system",
              content: "You draft short support replies. This transcript is a fictional example.",
            },
            { role: "user", content: "Order 1042 arrived damaged. I want a replacement." },
          ],
        },
        output: {
          messages: [
            {
              role: "assistant",
              content:
                "Sorry the mug arrived damaged. Order 1042 is eligible for a replacement under the example 30-day policy. I can ship another mug-example today.",
            },
          ],
        },
      }),
    ],
  };
}

function researchTrace(): NormalizedTrace {
  const t = START + 3 * 60 * MINUTE;
  return {
    traceId: "22222222222222222222222222222222",
    name: "Example: research agent",
    serviceName: "example-research",
    agentName: "research-agent",
    conversationId: "conv_example_research",
    spans: [
      span({
        spanId: "2222222222222221",
        parentSpanId: null,
        name: "invoke_agent research-agent",
        kind: "agent",
        operation: "invoke_agent",
        status: "error",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t,
        endedAt: t + 4200,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: "research-agent",
        errorMessage: null,
        attributes: { "agentscope.demo": true },
        input: { goal: "Summarize a fictional product changelog." },
      }),
      span({
        spanId: "2222222222222222",
        parentSpanId: "2222222222222221",
        name: "chat claude-haiku-4-5",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "anthropic",
        requestModel: "claude-haiku-4-5",
        responseModel: "claude-haiku-4-5",
        startedAt: t + 30,
        endedAt: t + 780,
        inputTokens: 400,
        outputTokens: 80,
        cacheReadTokens: null,
        reasoningTokens: null,
        finishReasons: ["end_turn"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        input: {
          messages: [
            { role: "user", content: "Plan how to summarize the fictional 1.4 changelog." },
          ],
        },
        output: {
          messages: [
            {
              role: "assistant",
              content: "Fetch the changelog, then summarize the two breaking notes.",
            },
          ],
        },
      }),
      span({
        spanId: "2222222222222223",
        parentSpanId: "2222222222222221",
        name: "execute_tool fetch_page",
        kind: "tool",
        operation: "execute_tool",
        status: "error",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t + 820,
        endedAt: t + 1500,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: "fetch_page",
        agentName: null,
        errorMessage: "timeout talking to the example docs host",
        input: { url: "https://example.invalid/changelog" },
        output: { error: "timeout" },
      }),
      span({
        spanId: "2222222222222224",
        parentSpanId: "2222222222222221",
        name: "execute_tool fetch_page",
        kind: "tool",
        operation: "execute_tool",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t + 1600,
        endedAt: t + 2100,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: "fetch_page",
        agentName: null,
        errorMessage: null,
        input: { url: "https://example.invalid/changelog" },
        output: { title: "Example changelog 1.4", notes: ["renamed retry header", "added replay"] },
      }),
      span({
        spanId: "2222222222222225",
        parentSpanId: "2222222222222221",
        name: "chat claude-haiku-4-5",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "anthropic",
        requestModel: "claude-haiku-4-5",
        responseModel: "claude-haiku-4-5",
        startedAt: t + 2200,
        endedAt: t + 4000,
        inputTokens: 900,
        outputTokens: 220,
        cacheReadTokens: 100,
        reasoningTokens: null,
        finishReasons: ["end_turn"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        input: {
          messages: [
            {
              role: "user",
              content:
                "Summarize the fictional changelog. The first fetch timed out and the retry succeeded.",
            },
          ],
        },
        output: {
          messages: [
            {
              role: "assistant",
              content:
                "Version 1.4 of the example product renames the retry header and adds replay.",
            },
          ],
        },
      }),
    ],
  };
}

function invoiceTrace(which: "a" | "b"): NormalizedTrace {
  const later = which === "b";
  const t = START + (later ? 26 : 24) * 60 * MINUTE;
  const traceId = later ? "44444444444444444444444444444444" : "33333333333333333333333333333333";
  const root = later ? "4444444444444441" : "3333333333333331";
  const llm = later ? "4444444444444442" : "3333333333333332";
  const prompt = later
    ? "Explain invoice line L2 for the fictional example account. Cite policy id POL-14."
    : "Explain invoice line L2 for the fictional example account.";
  const answer = later
    ? "Line L2 is a $12 platform fee. Policy POL-14 says the fee applies once per workspace each month."
    : "Line L2 is a $12 platform fee for the example workspace.";
  return {
    traceId,
    name: "Example: invoice explainer",
    serviceName: "example-billing",
    agentName: "invoice-explainer",
    conversationId: "conv_example_invoice",
    spans: [
      span({
        spanId: root,
        parentSpanId: null,
        name: "invoke_agent invoice-explainer",
        kind: "agent",
        operation: "invoke_agent",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: t,
        endedAt: t + (later ? 1500 : 900),
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: "invoice-explainer",
        errorMessage: null,
        attributes: { "agentscope.run": which, "agentscope.demo": true },
      }),
      span({
        spanId: llm,
        parentSpanId: root,
        name: "chat gpt-4o-mini",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: "gpt-4o-mini",
        startedAt: t + 40,
        endedAt: t + (later ? 1400 : 820),
        inputTokens: later ? 480 : 300,
        outputTokens: later ? 160 : 80,
        cacheReadTokens: null,
        reasoningTokens: null,
        finishReasons: ["stop"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: { "gen_ai.request.temperature": later ? 0.4 : 0.2, "agentscope.run": which },
        input: { messages: [{ role: "user", content: prompt }] },
        output: { messages: [{ role: "assistant", content: answer }] },
      }),
    ],
  };
}
