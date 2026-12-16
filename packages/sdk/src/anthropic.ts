import type { SpanHandle, SpanOptions, SpanStarter } from "./client.js";

export interface AnthropicLike {
  messages: {
    create: (body: Record<string, unknown>, options?: unknown) => Promise<unknown>;
  };
}

export interface AnthropicInstrumentOptions {
  parent: SpanStarter;
  captureContent?: boolean;
}

export function instrumentAnthropic<T extends AnthropicLike>(
  client: T,
  options: AnthropicInstrumentOptions,
): T {
  const original = client.messages.create.bind(client.messages);
  const wrapped = async (
    body: Record<string, unknown>,
    requestOptions?: unknown,
  ): Promise<unknown> => {
    const model = typeof body.model === "string" ? body.model : "unknown";
    const spanOptions: SpanOptions = {
      kind: "llm",
      operation: "chat",
      provider: "anthropic",
      requestModel: model,
      captureContent: options.captureContent,
      attributes: compact({
        "gen_ai.request.temperature":
          typeof body.temperature === "number" ? body.temperature : null,
        "gen_ai.request.max_tokens": typeof body.max_tokens === "number" ? body.max_tokens : null,
      }),
      ...(options.captureContent === false
        ? {}
        : { input: { system: body.system, messages: body.messages } }),
    };
    return options.parent.withSpan(`chat ${model}`, spanOptions, async (span) => {
      const result = await original(body, requestOptions);
      recordMessage(span, result, options.captureContent !== false);
      return result;
    });
  };
  return {
    ...client,
    messages: {
      ...client.messages,
      create: wrapped,
    },
  };
}

function recordMessage(span: SpanHandle, result: unknown, capture: boolean): void {
  if (!result || typeof result !== "object") return;
  const record = result as Record<string, unknown>;
  const usage = record.usage;
  if (usage && typeof usage === "object") {
    const tokens = usage as Record<string, unknown>;
    span.setUsage({
      ...(typeof tokens.input_tokens === "number" ? { inputTokens: tokens.input_tokens } : {}),
      ...(typeof tokens.output_tokens === "number" ? { outputTokens: tokens.output_tokens } : {}),
      ...(typeof tokens.cache_read_input_tokens === "number"
        ? { cacheReadTokens: tokens.cache_read_input_tokens }
        : {}),
    });
  }
  if (typeof record.model === "string") span.setResponseModel(record.model);
  if (typeof record.id === "string") span.setAttribute("gen_ai.response.id", record.id);
  if (typeof record.stop_reason === "string") span.setFinishReasons([record.stop_reason]);
  if (capture && "content" in record) span.setOutput(record.content);
}

function compact(
  attributes: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(Object.entries(attributes).filter((entry) => entry[1] !== null));
}
