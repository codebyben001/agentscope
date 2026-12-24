import {
  MOCK_REPLAY_LABEL,
  MockProvider,
  SYNTHETIC_TRACE_ID,
  syntheticTraceView,
} from "@agentscope/core";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  fetchMeta,
  resolveExhibitMode,
  type ExhibitMode,
  type Meta,
  type SpanPublic,
  type TraceDetail,
} from "./api";
import { privateBuildEnabled } from "./build";
import { barBox, exhibitFacts, formatCost, formatDuration, formatWhen, spanDepths } from "./layout";

const SYNTHETIC = syntheticTraceView();
const PRIVATE_BUILD = privateBuildEnabled();
const PrivateRoot = PRIVATE_BUILD
  ? lazy(() => import("./PrivateApp").then((mod) => ({ default: mod.PrivateApp })))
  : null;

export function App() {
  const route = useRoute();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaFailed, setMetaFailed] = useState(false);

  useEffect(() => {
    fetchMeta()
      .then((value) => {
        setMeta(value);
        setMetaFailed(false);
      })
      .catch((error: unknown) => {
        setMetaError(message(error));
        setMetaFailed(true);
      });
  }, []);

  const mode = resolveExhibitMode(meta, metaFailed, PRIVATE_BUILD);
  const detail = route.path.match(/^\/traces\/([0-9a-f]{32})$/);

  if (mode === "project" && meta && PrivateRoot) {
    return (
      <Suspense fallback={<div className="banner">Loading…</div>}>
        <PrivateRoot meta={meta} />
      </Suspense>
    );
  }

  return (
    <div className="shell">
      <header className="top">
        <a className="brand" href="/" onClick={(event) => navigate(event, route.go, "/")}>
          <div className="mark">as</div>
          <div>
            <h1>agentscope</h1>
            <p>tracing for agent runs</p>
          </div>
        </a>
        <nav>
          <a href="https://codebyben.dev">codebyben.dev</a>
          <a href="https://codebyben.dev/plugin">Install</a>
          <a href="https://github.com/codebyben001/agentscope">GitHub</a>
        </nav>
      </header>
      <main>
        <Banner meta={meta} error={metaError} mode={mode} />
        {detail?.[1] ? <Detail id={detail[1]} go={route.go} /> : <List go={route.go} />}
      </main>
      <footer className="footer">
        <span>AgentScope · deployed-commit {meta?.deployedCommit ?? "local"}</span>
        <span>
          <a href="https://codebyben.dev">codebyben.dev</a>
          {" · "}
          <a href="https://github.com/codebyben001/agentscope">
            github.com/codebyben001/agentscope
          </a>
        </span>
      </footer>
    </div>
  );
}

function Banner({
  meta,
  error,
  mode,
}: {
  meta: Meta | null;
  error: string | null;
  mode: ExhibitMode;
}) {
  if (error) {
    return (
      <div className="banner">
        <strong>synthetic trace.</strong> Could not load instance metadata. {error} Showing the
        synthetic exhibit only.
      </div>
    );
  }
  if (!meta) return <div className="banner">Loading…</div>;
  const priceVersion = meta.priceTable?.version ?? "unknown";
  return (
    <div className="banner">
      <strong>synthetic trace.</strong> This {mode}-only page shows one checked-in fictional run
      where a planned versioned write diverged into a force write. It is not live traffic.{" "}
      {MOCK_REPLAY_LABEL} Cost figures are estimates from published list prices ({priceVersion}),
      not an invoice. For a new task, use Inspect from the{" "}
      <a href="https://codebyben.dev/plugin">site install page</a>. Public marketplace commands
      still install the live release until a separately approved switch.
    </div>
  );
}

function List({ go }: { go: (href: string) => void }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [model, setModel] = useState("");
  const traces = filterSynthetic(q, status, model);

  return (
    <section>
      <div className="row">
        <label>
          Search
          <input
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="name or agent"
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="all">all</option>
            <option value="ok">ok</option>
            <option value="error">error</option>
          </select>
        </label>
        <label>
          Model
          <input
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="gpt-4o-mini"
          />
        </label>
      </div>
      {traces.length === 0 ? <p>No traces match these filters.</p> : null}
      {traces.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Name</th>
                <th>Agent</th>
                <th>When (UTC)</th>
                <th>Duration</th>
                <th>Tokens</th>
                <th>Est. cost</th>
              </tr>
            </thead>
            <tbody>
              {traces.map((trace) => (
                <tr key={trace.id}>
                  <td>
                    <span className={`pill ${trace.status}`}>{trace.status}</span>
                  </td>
                  <td>
                    <a
                      className="name"
                      href={`/traces/${trace.id}`}
                      onClick={(event) => navigate(event, go, `/traces/${trace.id}`)}
                    >
                      {trace.name}
                    </a>
                    {trace.demo ? <div className="mono muted">example</div> : null}
                  </td>
                  <td className="mono">{trace.agentName ?? "—"}</td>
                  <td className="mono">{formatWhen(trace.startedAt)}</td>
                  <td className="mono">{formatDuration(trace.durationMs)}</td>
                  <td className="mono">{trace.inputTokens + trace.outputTokens}</td>
                  <td className="mono">{formatCost(trace.costMicroUsd, trace.costComplete)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function Detail({ id, go }: { id: string; go: (href: string) => void }) {
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
    if (id === SYNTHETIC_TRACE_ID) {
      const value = { ...SYNTHETIC, dataSource: "synthetic" as const };
      setDetail(value);
      setActive(value.spans.find((span) => span.kind === "llm")?.id ?? value.spans[0]?.id ?? null);
      return;
    }
    setError("This exhibit shows only the bundled synthetic trace.");
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!detail) return <p className="muted">Loading trace…</p>;
  const depths = spanDepths(detail.spans);
  const span = detail.spans.find((item) => item.id === active) ?? null;

  return (
    <section>
      <p>
        <a href="/" onClick={(event) => navigate(event, go, "/")}>
          ← traces
        </a>
      </p>
      <h2>{detail.trace.name}</h2>
      <Divergence spans={detail.spans} />
      <div className="stats">
        <div className="card">
          <span>status</span>
          <strong>{detail.trace.status}</strong>
        </div>
        <div className="card">
          <span>duration</span>
          <strong>{formatDuration(detail.trace.durationMs)}</strong>
        </div>
        <div className="card">
          <span>tokens in / out</span>
          <strong>
            {detail.trace.inputTokens} / {detail.trace.outputTokens}
          </strong>
        </div>
        <div className="card">
          <span>est. cost</span>
          <strong>{formatCost(detail.trace.costMicroUsd, detail.trace.costComplete)}</strong>
        </div>
      </div>
      {detail.trace.errorMessage ? <p className="error">{detail.trace.errorMessage}</p> : null}
      <div className="waterfall">
        {detail.spans.map((item) => {
          const box = barBox(
            item.startedAt,
            item.endedAt,
            detail.trace.startedAt,
            detail.trace.durationMs,
          );
          return (
            <button
              key={item.id}
              className={[
                "span-row",
                item.id === active ? "selected" : "",
                item.attributes["agentscope.diverged"] === true ? "diverged" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => setActive(item.id)}
            >
              <span style={{ paddingLeft: (depths.get(item.id) ?? 0) * 14 }}>
                <span className={`pill ${item.kind}`}>{item.kind}</span> {item.name}
                {item.attributes["agentscope.diverged"] === true ? (
                  <span className="pill error"> diverged</span>
                ) : null}
              </span>
              <span className="track" aria-hidden="true">
                <span className={`bar ${item.kind}`} style={box} />
              </span>
              <span className="mono">{formatDuration(item.durationMs)}</span>
            </button>
          );
        })}
      </div>
      <div className="panel">
        <div className="card">
          <span>by model</span>
          {detail.breakdown.byModel.length === 0 ? <p className="muted">No model calls.</p> : null}
          {detail.breakdown.byModel.map((row) => (
            <p key={row.model} className="mono">
              {row.model} · {row.calls} calls · {row.inputTokens}/{row.outputTokens} tok ·{" "}
              {row.unpriced ? "unpriced" : formatCost(row.costMicroUsd, true)}
            </p>
          ))}
        </div>
        <div className="card">
          <span>by kind</span>
          {detail.breakdown.byKind.map((row) => (
            <p key={row.kind} className="mono">
              {row.kind} · {row.count} · {formatDuration(row.durationMs)}
            </p>
          ))}
        </div>
      </div>
      {span ? <SpanPanel span={span} suggestion={detail.suggest[span.id] ?? ""} /> : null}
    </section>
  );
}

function Divergence({ spans }: { spans: SpanPublic[] }) {
  const facts = exhibitFacts(spans);
  if (facts.observed === "unknown" && facts.planned === "unknown") return null;
  return (
    <div className="card exhibit-facts">
      <p>
        <strong>planned call</strong> {facts.planned}
      </p>
      <p>
        <strong>observed call</strong> {facts.observed}
      </p>
      <p className="error">
        <strong>error</strong> {facts.error}
      </p>
      <p>
        <strong>effect</strong> {facts.effect}. The error does not show that data changed.
      </p>
    </div>
  );
}

function SpanPanel({ span, suggestion }: { span: SpanPublic; suggestion: string }) {
  const [prompt, setPrompt] = useState(suggestion);
  const [result, setResult] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPrompt(suggestion);
    setResult(null);
    setNote(null);
    setError(null);
  }, [span.id, suggestion]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const response = await new MockProvider().complete({
        model: span.requestModel ?? span.responseModel ?? "unknown",
        prompt,
      });
      setResult(response.text);
      setNote(
        `${response.note} ${response.provider} · ${response.model} · est. ${response.inputTokens}/${response.outputTokens} tokens`,
      );
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3>{span.name}</h3>
      <p className="mono muted">
        {span.provider ?? "no provider"} · {span.requestModel ?? "no model"} ·{" "}
        {span.inputTokens ?? 0}/{span.outputTokens ?? 0} tok ·{" "}
        {formatCost(span.costMicroUsd, span.costMicroUsd !== null)}
      </p>
      {span.errorMessage ? <p className="error">{span.errorMessage}</p> : null}
      <div className="panel">
        <div>
          <p className="mono muted">input</p>
          <pre>{pretty(span.input)}</pre>
        </div>
        <div>
          <p className="mono muted">output</p>
          <pre>{pretty(span.output)}</pre>
        </div>
      </div>
      {span.kind === "llm" ? (
        <div className="card replay-card">
          <span>{MOCK_REPLAY_LABEL}</span>
          <p className="muted">No tool is rerun. Replay changes only synthetic model output.</p>
          <textarea
            aria-label="edited prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
          />
          <p>
            <button
              className="btn"
              disabled={busy || prompt.trim().length === 0}
              onClick={() => void run()}
            >
              {busy ? "Running…" : "Run replay"}
            </button>
          </p>
          {error ? <p className="error">{error}</p> : null}
          {note ? <p className="mono muted">{note}</p> : null}
          {result ? <pre>{result}</pre> : null}
        </div>
      ) : null}
    </section>
  );
}

function useRoute() {
  const [href, setHref] = useState(`${window.location.pathname}${window.location.search}`);
  useEffect(() => {
    const onPop = () => setHref(`${window.location.pathname}${window.location.search}`);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const url = new URL(href, window.location.origin);
  return {
    path: url.pathname,
    go(next: string) {
      window.history.pushState({}, "", next);
      setHref(`${window.location.pathname}${window.location.search}`);
    },
  };
}

function navigate(
  event: { preventDefault(): void; metaKey: boolean; ctrlKey: boolean },
  go: (href: string) => void,
  href: string,
) {
  if (event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  go(href);
}

function filterSynthetic(q: string, status: string, model: string): TraceDetail["trace"][] {
  const trace = SYNTHETIC.trace;
  const query = q.trim().toLowerCase();
  if (query) {
    const hay = `${trace.name}\n${trace.agentName ?? ""}\n${trace.serviceName ?? ""}`.toLowerCase();
    if (!hay.includes(query)) return [];
  }
  if (status !== "all" && trace.status !== status) return [];
  const needle = model.trim().toLowerCase();
  if (needle) {
    const hit = SYNTHETIC.spans.some((span) =>
      `${span.requestModel ?? ""}\n${span.responseModel ?? ""}`.toLowerCase().includes(needle),
    );
    if (!hit) return [];
  }
  return [trace];
}

function pretty(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "request failed";
}
