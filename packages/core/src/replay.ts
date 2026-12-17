import { MOCK_REPLAY_LABEL } from "./demo.js";
import { HttpError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { z } from "zod";

export interface CompletionRequest {
  model: string;
  prompt: string;
  system?: string;
}

export interface CompletionResult {
  provider: string;
  model: string;
  text: string;
  inputTokens: number;
  outputTokens: number;
  mock: boolean;
  note: string;
}

export interface CompletionProvider {
  readonly id: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

const replaySchema = z.strictObject({
  traceId: z.string().regex(/^[0-9a-fA-F]{32}$/),
  spanId: z.string().regex(/^[0-9a-fA-F]{16}$/),
  prompt: z.string().min(1).max(LIMITS.maxPromptChars),
  system: z.string().max(LIMITS.maxSystemChars).optional(),
});

export interface ReplayCommand {
  traceId: string;
  spanId: string;
  prompt: string;
  system?: string;
}

export function parseReplayCommand(body: unknown): ReplayCommand {
  const parsed = replaySchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(
      400,
      parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ")
        .slice(0, 300),
    );
  }
  return {
    traceId: parsed.data.traceId.toLowerCase(),
    spanId: parsed.data.spanId.toLowerCase(),
    prompt: parsed.data.prompt,
    ...(parsed.data.system !== undefined ? { system: parsed.data.system } : {}),
  };
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export class MockProvider implements CompletionProvider {
  readonly id = "mock";

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const text = mockCompletion(request);
    return {
      provider: "mock",
      model: request.model,
      text,
      inputTokens: estimateTokens(`${request.system ?? ""}\n${request.prompt}`),
      outputTokens: estimateTokens(text),
      mock: true,
      note: MOCK_REPLAY_LABEL,
    };
  }
}

export function mockCompletion(request: CompletionRequest): string {
  return [
    `[mock:${request.model}]`,
    "No external model was called. This is the built-in mock provider.",
    "",
    request.system ? `System: ${request.system}` : "",
    "Edited prompt:",
    request.prompt.trim(),
    "",
    `fingerprint:${fnv1a(request.prompt)}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
