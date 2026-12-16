import type { SpanHandle, SpanOptions, SpanStarter } from "./client.js";

export interface OpenAILike {
  chat: {
    completions: {
      create: (body: Record<string, unknown>, options?: unknown) => Promise<unknown>;
    };
  };
}

export interface InstrumentOptions {
  parent: SpanStarter;
  captureContent?: boolean;
}

export function instrumentOpenAI<T extends OpenAILike>(client: T, options: InstrumentOptions): T {
  const original = client.chat.completions.create.bind(client.chat.completions);
  const wrapped = async (
    body: Record<string, unknown>,
    requestOptions?: unknown,
  ): Promise<unknown> => {
    const model = typeof body.model === "string" ? body.model : "unknown";
    const spanOptions: SpanOptions = {
      kind: "llm",
      operation: "chat",
      provider: "openai",
      requestModel: model,
      captureContent: options.captureContent,
      attributes: compact({
        "gen_ai.request.temperature": numberOrNull(body.temperature),
        "gen_ai.request.max_tokens": numberOrNull(body.max_tokens ?? body.max_completion_tokens),
        "gen_ai.request.stream": body.stream === true ? true : null,
      }),
      ...(options.captureContent === false ? {} : { input: body.messages }),
    };
    const span = options.parent.startSpan(`chat ${model}`, spanOptions);
    try {
      const result = await original(body, requestOptions);
      if (isAsyncIterable(result)) return wrapIterator(result, span);
      recordChatCompletion(span, result, options.captureContent !== false);
      span.end();
      return result;
    } catch (error) {
      span.end(error);
      throw error;
    }
  };
  return {
    ...client,
    chat: {
      ...client.chat,
      completions: {
        ...client.chat.completions,
        create: wrapped,
      },
    },
  };
}

function recordChatCompletion(span: SpanHandle, result: unknown, capture: boolean): void {
  if (!result || typeof result !== "object") return;
  const record = result as Record<string, unknown>;
  const usage = record.usage;
  if (usage && typeof usage === "object") {
    const tokens = usage as Record<string, unknown>;
    const details = tokens.prompt_tokens_details;
    span.setUsage({
      ...(typeof tokens.prompt_tokens === "number" ? { inputTokens: tokens.prompt_tokens } : {}),
      ...(typeof tokens.completion_tokens === "number"
        ? { outputTokens: tokens.completion_tokens }
        : {}),
      ...(details &&
      typeof details === "object" &&
      typeof (details as { cached_tokens?: unknown }).cached_tokens === "number"
        ? { cacheReadTokens: (details as { cached_tokens: number }).cached_tokens }
        : {}),
    });
  }
  if (typeof record.model === "string") span.setResponseModel(record.model);
  if (typeof record.id === "string") span.setAttribute("gen_ai.response.id", record.id);
  if (Array.isArray(record.choices)) {
    const reasons = record.choices
      .map((choice) =>
        choice &&
        typeof choice === "object" &&
        typeof (choice as { finish_reason?: unknown }).finish_reason === "string"
          ? (choice as { finish_reason: string }).finish_reason
          : null,
      )
      .filter((reason): reason is string => reason !== null);
    if (reasons.length > 0) span.setFinishReasons(reasons);
    if (capture) span.setOutput(record.choices);
  }
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return value != null && typeof value === "object" && Symbol.asyncIterator in value;
}

function wrapIterator(source: AsyncIterable<unknown>, span: SpanHandle): AsyncIterable<unknown> {
  return {
    async *[Symbol.asyncIterator]() {
      try {
        for await (const chunk of source) {
          recordChatCompletion(span, chunk, false);
          yield chunk;
        }
        span.end();
      } catch (error) {
        span.setAttribute("error.type", error instanceof Error ? error.name : "Error");
        span.end(error);
        throw error;
      }
    },
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function compact(
  attributes: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(Object.entries(attributes).filter((entry) => entry[1] !== null));
}
