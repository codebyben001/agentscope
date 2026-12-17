import { suggestPrompt } from "./diff.js";
import { breakdownOf, type SpanPublic, type TraceDetail, type TraceSummary } from "./model.js";
import type { NormalizedTrace } from "./model.js";
import { prepareTrace } from "./prepare.js";

const START = Date.UTC(2026, 11, 1, 15, 0, 0);

export const SYNTHETIC_TRACE_ID = "d17e0000d17e0000d17e0000d17e0000";
export const MOCK_REPLAY_LABEL = "Mock replay. Model step only; tools are not rerun.";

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

export function syntheticTrace(): NormalizedTrace {
  const root = "d17e000000000001";
  return {
    traceId: SYNTHETIC_TRACE_ID,
    name: "Synthetic: replacement diverged into a refund",
    serviceName: "synthetic-checkout",
    agentName: "checkout",
    conversationId: "conv_synthetic_divergence",
    spans: [
      span({
        spanId: root,
        parentSpanId: null,
        name: "invoke_agent checkout",
        kind: "agent",
        operation: "invoke_agent",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: START,
        endedAt: START + 1600,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: "checkout",
        errorMessage: null,
        attributes: { "gen_ai.agent.name": "checkout", "agentscope.synthetic": true },
        input: { goal: "Fictional order 1042. This trace is synthetic." },
      }),
      span({
        spanId: "d17e000000000002",
        parentSpanId: root,
        name: "retrieval return-policy",
        kind: "retrieval",
        operation: "retrieval",
        status: "ok",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: START + 40,
        endedAt: START + 180,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: null,
        agentName: null,
        errorMessage: null,
        input: { query: "damaged order replacement policy" },
        output: {
          documents: [{ id: "policy-synthetic", text: "Replacements ship before refunds." }],
        },
      }),
      span({
        spanId: "d17e000000000003",
        parentSpanId: root,
        name: "chat gpt-4o-mini",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: "gpt-4o-mini",
        startedAt: START + 200,
        endedAt: START + 700,
        inputTokens: 200,
        outputTokens: 40,
        cacheReadTokens: null,
        reasoningTokens: null,
        finishReasons: ["stop"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: { "agentscope.plannedTool": "ship_replacement", "agentscope.synthetic": true },
        input: {
          messages: [{ role: "user", content: "Order 1042 arrived damaged. Ship a replacement." }],
        },
        output: {
          messages: [{ role: "assistant", content: "Plan: call ship_replacement for order 1042." }],
        },
      }),
      span({
        spanId: "d17e000000000004",
        parentSpanId: root,
        name: "execute_tool issue_refund",
        kind: "tool",
        operation: "execute_tool",
        status: "error",
        provider: null,
        requestModel: null,
        responseModel: null,
        startedAt: START + 720,
        endedAt: START + 900,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null,
        toolName: "issue_refund",
        agentName: null,
        errorMessage: "diverged from planned tool ship_replacement",
        attributes: {
          "agentscope.diverged": true,
          "agentscope.plannedTool": "ship_replacement",
          "agentscope.synthetic": true,
        },
        input: { order: "1042", action: "issue_refund" },
      }),
      span({
        spanId: "d17e000000000005",
        parentSpanId: root,
        name: "chat gpt-4o-mini",
        kind: "llm",
        operation: "chat",
        status: "ok",
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: "gpt-4o-mini",
        startedAt: START + 920,
        endedAt: START + 1400,
        inputTokens: 80,
        outputTokens: 30,
        cacheReadTokens: null,
        reasoningTokens: null,
        finishReasons: ["stop"],
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: { "agentscope.synthetic": true },
        input: {
          messages: [
            {
              role: "user",
              content: "issue_refund failed. The plan was ship_replacement.",
            },
          ],
        },
        output: {
          messages: [
            {
              role: "assistant",
              content: "The run diverged: issue_refund ran instead of ship_replacement.",
            },
          ],
        },
      }),
    ],
  };
}

export function demoTraces(): NormalizedTrace[] {
  return [syntheticTrace()];
}

const reservedDemoTraceIds = new Set(demoTraces().map((trace) => trace.traceId));

export function isReservedDemoTraceId(traceId: string): boolean {
  return reservedDemoTraceIds.has(traceId);
}

export function syntheticTraceView(): TraceDetail & { suggest: Record<string, string> } {
  const prepared = prepareTrace(syntheticTrace());
  const trace: TraceSummary = { ...prepared.summary, demo: true };
  const spans: SpanPublic[] = prepared.spans.map((span) => ({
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
    input: span.input,
    output: span.output,
  }));
  const suggest: Record<string, string> = {};
  for (const span of spans) {
    if (span.kind === "llm") suggest[span.id] = suggestPrompt(span.input);
  }
  return { trace, spans, breakdown: breakdownOf(spans), suggest };
}

export function syntheticFixtureReport(): string {
  const trace = syntheticTrace();
  const prepared = prepareTrace(trace);
  const diverged = trace.spans.find((span) => span.attributes["agentscope.diverged"] === true);
  const planned = trace.spans.find(
    (span) => span.attributes["agentscope.plannedTool"] === "ship_replacement",
  );
  const plannedTool =
    typeof planned?.attributes["agentscope.plannedTool"] === "string"
      ? planned.attributes["agentscope.plannedTool"]
      : "none";
  return [
    `traceId: ${trace.traceId}`,
    `name: ${trace.name}`,
    `status: ${prepared.summary.status}`,
    `diverged: ${diverged?.toolName ?? "none"}`,
    `planned: ${plannedTool}`,
    `spans: ${trace.spans.length}`,
    `path: /traces/${trace.traceId}`,
    "",
  ].join("\n");
}
