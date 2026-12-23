export interface Bar {
  id: string;
  parentSpanId: string | null;
}

export function spanDepths(spans: Bar[]): Map<string, number> {
  const byId = new Map(spans.map((span) => [span.id, span]));
  const cache = new Map<string, number>();

  const depth = (id: string, guard: Set<string>): number => {
    const cached = cache.get(id);
    if (cached !== undefined) return cached;
    if (guard.has(id)) return 0;
    guard.add(id);
    const parent = byId.get(id)?.parentSpanId;
    const value = parent && byId.has(parent) ? Math.min(12, depth(parent, guard) + 1) : 0;
    cache.set(id, value);
    return value;
  };

  for (const span of spans) depth(span.id, new Set());
  return cache;
}

export function barBox(
  startedAt: number,
  endedAt: number,
  traceStart: number,
  traceDuration: number,
): { left: string; width: string } {
  const duration = Math.max(traceDuration, 1);
  const left = clamp(((startedAt - traceStart) / duration) * 100);
  const width = clamp(Math.max(0.8, ((Math.max(endedAt, startedAt) - startedAt) / duration) * 100));
  return { left: `${left}%`, width: `${Math.min(width, 100 - left)}%` };
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function formatCost(microUsd: number | null, complete: boolean): string {
  if (microUsd === null) return "unpriced";
  const sign = microUsd < 0 ? "-" : "";
  const usd = Math.abs(microUsd) / 1_000_000;
  const text = `${sign}$${usd < 0.01 ? usd.toFixed(6) : usd.toFixed(4)}`;
  return complete ? text : `${text} partial`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  if (Math.abs(ms) < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export interface ExhibitSpan {
  name: string;
  kind: string;
  toolName: string | null;
  errorMessage: string | null;
  attributes: Record<string, unknown>;
  output: unknown;
}

export function exhibitFacts(spans: ExhibitSpan[]): {
  planned: string;
  observed: string;
  error: string;
  effect: "unknown";
} {
  const diverged = spans.find((span) => span.attributes["agentscope.diverged"] === true);
  const plannedSpan =
    spans.find(
      (span) =>
        span.kind === "llm" && typeof span.attributes["agentscope.plannedTool"] === "string",
    ) ?? spans.find((span) => typeof span.attributes["agentscope.plannedTool"] === "string");
  const planned =
    typeof plannedSpan?.attributes["agentscope.plannedTool"] === "string"
      ? plannedSpan.attributes["agentscope.plannedTool"]
      : "unknown";
  return {
    planned,
    observed: diverged?.toolName ?? diverged?.name ?? "unknown",
    error: diverged?.errorMessage ?? "unknown",
    effect: "unknown",
  };
}

export function formatWhen(ms: number): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hourCycle: "h23",
  }).format(new Date(ms));
}
