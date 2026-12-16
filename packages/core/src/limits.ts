export const LIMITS = {
  maxBodyBytes: 1_048_576,
  maxTracesPerRequest: 20,
  maxSpansPerTrace: 200,
  maxNameLength: 200,
  maxIdHexTrace: 32,
  maxIdHexSpan: 16,
  maxAttributes: 64,
  maxAttributeKey: 128,
  maxAttributeString: 2_000,
  maxInlineBytes: 4_096,
  maxPayloadBytes: 256_000,
  maxJsonDepth: 12,
  maxJsonNodes: 2_000,
  maxPromptChars: 8_000,
  maxSystemChars: 4_000,
  maxErrorMessage: 500,
  maxListLimit: 100,
  defaultListLimit: 50,
  maxQueryChars: 200,
  minTimestampMs: Date.UTC(2020, 0, 1),
  maxFutureSkewMs: 24 * 60 * 60 * 1000,
  maxTokens: 1_000_000_000,
} as const;

export const DEMO_PROJECT_ID = "proj_demo";

export const PRICE_TABLE_VERSION = "2026-12-16";
