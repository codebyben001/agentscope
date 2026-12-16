export { AgentScope, ExportError, withSpan } from "./client.js";
export type {
  AgentScopeOptions,
  SpanHandle,
  SpanKind,
  SpanOptions,
  SpanStarter,
  SpanStatus,
  TraceHandle,
  Usage,
  WireSpan,
  WireTrace,
} from "./client.js";
export { instrumentOpenAI } from "./openai.js";
export type { InstrumentOptions, OpenAILike } from "./openai.js";
export { instrumentAnthropic } from "./anthropic.js";
export type { AnthropicInstrumentOptions, AnthropicLike } from "./anthropic.js";
