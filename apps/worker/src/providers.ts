import {
  estimateTokens,
  HttpError,
  type CompletionProvider,
  type CompletionRequest,
  type CompletionResult,
} from "@agentscope/core";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

export const PAID_OPENAI_REPLAY_LABEL = "Paid OpenAI replay. Model step only; tools are not rerun.";
export const PAID_ANTHROPIC_REPLAY_LABEL =
  "Paid Anthropic replay. Model step only; tools are not rerun.";

function bindFetch(impl: typeof fetch): typeof fetch {
  return ((input, init) => impl.call(globalThis, input, init)) as typeof fetch;
}

export class OpenAIProvider implements CompletionProvider {
  readonly id = "openai";

  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly apiKey: string,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.fetchImpl = bindFetch(fetchImpl);
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const response = await this.fetchImpl(OPENAI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        temperature: 0,
        messages: [
          ...(request.system ? [{ role: "system", content: request.system }] : []),
          { role: "user", content: request.prompt },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new HttpError(502, `openai replay failed (${response.status})`);
    const payload = (await response.json()) as {
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: { message?: { content?: string } }[];
    };
    const text = payload.choices?.[0]?.message?.content ?? "";
    return {
      provider: "openai",
      model: payload.model ?? request.model,
      text,
      inputTokens: payload.usage?.prompt_tokens ?? estimateTokens(request.prompt),
      outputTokens: payload.usage?.completion_tokens ?? estimateTokens(text),
      mock: false,
      note: `${PAID_OPENAI_REPLAY_LABEL} Completed with the server-configured OpenAI key. The browser did not supply a credential.`,
    };
  }
}

export class AnthropicProvider implements CompletionProvider {
  readonly id = "anthropic";

  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly apiKey: string,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.fetchImpl = bindFetch(fetchImpl);
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const response = await this.fetchImpl(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: 1024,
        temperature: 0,
        ...(request.system ? { system: request.system } : {}),
        messages: [{ role: "user", content: request.prompt }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new HttpError(502, `anthropic replay failed (${response.status})`);
    const payload = (await response.json()) as {
      model?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
      content?: { type?: string; text?: string }[];
    };
    const text = payload.content?.find((part) => part.type === "text")?.text ?? "";
    return {
      provider: "anthropic",
      model: payload.model ?? request.model,
      text,
      inputTokens: payload.usage?.input_tokens ?? estimateTokens(request.prompt),
      outputTokens: payload.usage?.output_tokens ?? estimateTokens(text),
      mock: false,
      note: `${PAID_ANTHROPIC_REPLAY_LABEL} Completed with the server-configured Anthropic key. The browser did not supply a credential.`,
    };
  }
}
