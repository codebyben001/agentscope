export { HttpError, isHttpError } from "./errors.js";
export { LIMITS, DEMO_PROJECT_ID, PRICE_TABLE_VERSION } from "./limits.js";
export {
  bytesToHex,
  randomHex,
  newTraceId,
  newSpanId,
  isTraceId,
  isSpanId,
  normalizeHexId,
  isApiKeyShape,
  sha256Hex,
  timingSafeEqual,
  payloadKey,
} from "./ids.js";
export { redact } from "./redact.js";
export { assertBoundedJson, parseJson, readLimitedBody, decodeUtf8 } from "./json.js";
export { MODEL_PRICES, estimateCost, lookupModelPrice } from "./cost.js";
export type { CostEstimate, ModelPrice, UnpricedEstimate } from "./cost.js";
export { kindFromOperation, breakdownOf } from "./model.js";
export type {
  Breakdown,
  KindBreakdown,
  ModelBreakdown,
  NormalizedSpan,
  NormalizedTrace,
  RunStatus,
  SpanKind,
  SpanPublic,
  TraceDetail,
  TraceSummary,
} from "./model.js";
export { parseNativeIngest, assertTime } from "./native.js";
export { parseOtlpJson, unixNanoToMs } from "./otlp.js";
export type { OtlpIngestResult } from "./otlp.js";
export { diffLines, payloadText, suggestPrompt } from "./diff.js";
export type { DiffLine, LineDiff } from "./diff.js";
export { MockProvider, estimateTokens, mockCompletion, parseReplayCommand } from "./replay.js";
export type {
  CompletionProvider,
  CompletionRequest,
  CompletionResult,
  ReplayCommand,
} from "./replay.js";
export { prepareTrace, escapeLike, encodeCursor, decodeCursor } from "./prepare.js";
export type { PreparedSpan, PreparedTrace } from "./prepare.js";
export {
  demoTraces,
  isReservedDemoTraceId,
  syntheticTrace,
  syntheticTraceView,
  syntheticFixtureReport,
  SYNTHETIC_TRACE_ID,
  MOCK_REPLAY_LABEL,
} from "./demo.js";
export { MemoryRateLimiter } from "./rate-limit.js";
export type { RateDecision } from "./rate-limit.js";
