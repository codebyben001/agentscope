import { newSpanId, newTraceId } from "./ids.js";

export type SpanKind = "llm" | "tool" | "retrieval" | "agent" | "internal";
export type SpanStatus = "ok" | "error" | "unset";

export interface SpanOptions {
  kind?: SpanKind;
  operation?: string;
  provider?: string;
  requestModel?: string;
  attributes?: Record<string, string | number | boolean | null>;
  input?: unknown;
  captureContent?: boolean;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
}

export interface WireSpan {
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: SpanKind;
  operation?: string;
  status: SpanStatus;
  provider?: string;
  requestModel?: string;
  responseModel?: string;
  startedAt: number;
  endedAt: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
  finishReasons?: string[];
  toolName?: string;
  agentName?: string;
  errorMessage?: string;
  attributes?: Record<string, string | number | boolean | null>;
  input?: unknown;
  output?: unknown;
}

export interface WireTrace {
  traceId: string;
  name: string;
  serviceName?: string;
  agentName?: string;
  conversationId?: string;
  spans: WireSpan[];
}

export interface SpanStarter {
  readonly traceId: string;
  startSpan(name: string, options?: SpanOptions): SpanHandle;
  withSpan<T>(
    name: string,
    options: SpanOptions,
    fn: (span: SpanHandle) => Promise<T> | T,
  ): Promise<T>;
}

export interface SpanHandle extends SpanStarter {
  readonly spanId: string;
  setAttribute(key: string, value: string | number | boolean | null): void;
  setUsage(usage: Usage): void;
  setResponseModel(model: string): void;
  setFinishReasons(reasons: string[]): void;
  setOutput(value: unknown): void;
  setInput(value: unknown): void;
  setToolName(name: string): void;
  end(error?: unknown): void;
}

export interface TraceHandle extends SpanStarter {
  end(): Promise<void>;
}

interface MutableSpan {
  wire: WireSpan;
  captureContent: boolean;
  closed: boolean;
}

export interface AgentScopeOptions {
  endpoint: string;
  apiKey: string;
  serviceName?: string;
  agentName?: string;
  fetch?: typeof fetch;
  captureContent?: boolean;
  onError?: (error: unknown) => void;
}

export class ExportError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ExportError";
    this.status = status;
  }
}

export class AgentScope {
  private readonly traces = new Map<string, WireTrace>();
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly serviceName: string | undefined;
  private readonly agentName: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly captureContent: boolean;
  private readonly onError: ((error: unknown) => void) | undefined;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: AgentScopeOptions) {
    if (!options.endpoint || !options.apiKey) {
      throw new Error("AgentScope requires endpoint and apiKey");
    }
    this.endpoint = options.endpoint.replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.serviceName = options.serviceName;
    this.agentName = options.agentName;
    this.fetchImpl = options.fetch ?? fetch;
    this.captureContent = options.captureContent ?? false;
    this.onError = options.onError;
  }

  trace(
    name: string,
    attributes?: { agentName?: string; conversationId?: string; serviceName?: string },
  ): TraceHandle {
    const traceId = newTraceId();
    const wire: WireTrace = {
      traceId,
      name: name.slice(0, 200),
      spans: [],
      ...(this.serviceName || attributes?.serviceName
        ? { serviceName: attributes?.serviceName ?? this.serviceName }
        : {}),
      ...(this.agentName || attributes?.agentName
        ? { agentName: attributes?.agentName ?? this.agentName }
        : {}),
      ...(attributes?.conversationId ? { conversationId: attributes.conversationId } : {}),
    };
    this.traces.set(traceId, wire);
    return this.makeTrace(wire);
  }

  async flush(): Promise<void> {
    const batch = [...this.traces.values()].filter((trace) => trace.spans.length > 0);
    if (batch.length === 0) return;
    for (const trace of batch) this.traces.delete(trace.traceId);
    await this.enqueue(() => this.post(batch)).catch((error: unknown) => {
      for (const trace of batch) {
        const current = this.traces.get(trace.traceId);
        if (current) current.spans.unshift(...trace.spans);
        else this.traces.set(trace.traceId, trace);
      }
      this.onError?.(error);
      throw error;
    });
  }

  async shutdown(): Promise<void> {
    await this.flush();
  }

  private makeTrace(trace: WireTrace): TraceHandle {
    const handle: TraceHandle = {
      traceId: trace.traceId,
      startSpan: (name, options) => this.makeSpan(trace, null, name, options ?? {}),
      withSpan: (name, options, fn) => runWithSpan(handle, name, options, fn),
      end: async () => {
        for (const span of trace.spans) {
          if (span.status === "unset") {
            span.endedAt = Date.now();
            span.status = "ok";
          }
        }
        await this.flush();
      },
    };
    return handle;
  }

  private makeSpan(
    trace: WireTrace,
    parentSpanId: string | null,
    name: string,
    options: SpanOptions,
  ): SpanHandle {
    const wire: WireSpan = {
      spanId: newSpanId(),
      name: name.slice(0, 200),
      kind: options.kind ?? "internal",
      status: "unset",
      startedAt: Date.now(),
      endedAt: Date.now(),
      ...(parentSpanId ? { parentSpanId } : {}),
      ...(options.operation ? { operation: options.operation } : {}),
      ...(options.provider ? { provider: options.provider } : {}),
      ...(options.requestModel ? { requestModel: options.requestModel } : {}),
      ...(options.attributes ? { attributes: { ...options.attributes } } : {}),
    };
    const captureContent = options.captureContent ?? this.captureContent;
    if (captureContent && options.input !== undefined) wire.input = options.input;
    trace.spans.push(wire);
    const mutable: MutableSpan = { wire, captureContent, closed: false };
    const span: SpanHandle = {
      traceId: trace.traceId,
      spanId: wire.spanId,
      setAttribute(key, value) {
        if (key === "__proto__" || key === "constructor" || key === "prototype") return;
        wire.attributes = { ...wire.attributes, [key.slice(0, 128)]: value };
      },
      setUsage(usage) {
        if (usage.inputTokens !== undefined) wire.inputTokens = clampToken(usage.inputTokens);
        if (usage.outputTokens !== undefined) wire.outputTokens = clampToken(usage.outputTokens);
        if (usage.cacheReadTokens !== undefined)
          wire.cacheReadTokens = clampToken(usage.cacheReadTokens);
        if (usage.reasoningTokens !== undefined)
          wire.reasoningTokens = clampToken(usage.reasoningTokens);
      },
      setResponseModel(model) {
        wire.responseModel = model.slice(0, 128);
      },
      setFinishReasons(reasons) {
        wire.finishReasons = reasons.slice(0, 8).map((reason) => reason.slice(0, 64));
      },
      setOutput(value) {
        if (mutable.captureContent) wire.output = value;
      },
      setInput(value) {
        if (mutable.captureContent) wire.input = value;
      },
      setToolName(name) {
        wire.toolName = name.slice(0, 128);
      },
      end(error) {
        if (mutable.closed) return;
        mutable.closed = true;
        wire.endedAt = Date.now();
        if (error !== undefined) {
          wire.status = "error";
          wire.errorMessage = (error instanceof Error ? error.message : "error").slice(0, 500);
        } else if (wire.status === "unset") {
          wire.status = "ok";
        }
      },
      startSpan: (childName, childOptions) =>
        this.makeSpan(trace, wire.spanId, childName, childOptions ?? {}),
      withSpan(childName, childOptions, fn) {
        return runWithSpan(span, childName, childOptions, fn);
      },
    };
    return span;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async post(traces: WireTrace[]): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/api/v1/ingest`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ traces }),
      });
    } catch (error) {
      throw new ExportError(0, error instanceof Error ? error.message : "network error");
    }
    if (!response.ok) {
      throw new ExportError(response.status, `ingest failed (${response.status})`);
    }
  }
}

async function runWithSpan<T>(
  parent: SpanStarter,
  name: string,
  options: SpanOptions,
  fn: (span: SpanHandle) => Promise<T> | T,
): Promise<T> {
  const span = parent.startSpan(name, options);
  try {
    const value = await fn(span);
    span.end();
    return value;
  } catch (error) {
    span.end(error);
    throw error;
  }
}

function clampToken(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), 1_000_000_000);
}

export async function withSpan<T>(
  parent: SpanStarter,
  name: string,
  options: SpanOptions,
  fn: (span: SpanHandle) => Promise<T> | T,
): Promise<T> {
  return parent.withSpan(name, options, fn);
}
