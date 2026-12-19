import {
  MOCK_REPLAY_LABEL,
  MockProvider,
  SYNTHETIC_TRACE_ID,
  syntheticTraceView,
} from "@agentscope/core";
import { useEffect, useState } from "react";
import {
  fetchDiff,
  fetchMeta,
  fetchTrace,
  fetchTraces,
  replay,
  setApiKey,
  type DiffResponse,
  type Meta,
  type SpanPublic,
  type TraceDetail,
  type TraceSummary,
} from "./api";
import { barBox, formatCost, formatDuration, formatWhen, spanDepths } from "./layout";

const SYNTHETIC = syntheticTraceView();

export function App() {
  const route = useRoute();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [apiKey, setKey] = useState(() => {
    const stored = sessionStorage.getItem("agentscope.projectKey") ?? "";
    setApiKey(stored);
    return stored;
  });

  function saveKey(value: string) {
    const next = value.trim();
    setKey(next);
    setApiKey(next);
    if (next) sessionStorage.setItem("agentscope.projectKey", next);
    else sessionStorage.removeItem("agentscope.projectKey");
  }

  useEffect(() => {
    fetchMeta()
      .then(setMeta)
      .catch((error: unknown) => setMetaError(message(error)));
  }, []);

  const detail = route.path.match(/^\/traces\/([0-9a-f]{32})$/);
  const diff = route.path.startsWith("/diff");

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
          <a href="https://github.com/codebyben001/agentscope">GitHub</a>
        </nav>
      </header>
      <main>
        <Banner meta={meta} error={metaError} signedIn={apiKey.length > 0} />
        <KeyField value={apiKey} onChange={saveKey} />
        {detail?.[1] ? (
          <Detail id={detail[1]} go={route.go} signedIn={apiKey.length > 0} />
        ) : diff ? (
          <DiffView search={route.search} go={route.go} signedIn={apiKey.length > 0} />
        ) : (
          <List
            go={route.go}
            selected={selected}
            setSelected={setSelected}
            signedIn={apiKey.length > 0}
            apiKey={apiKey}
          />
        )}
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
  signedIn,
}: {
  meta: Meta | null;
  error: string | null;
  signedIn: boolean;
}) {
  if (error) return <div className="banner">Could not load instance metadata. {error}</div>;
  if (!meta) return <div className="banner">Loading…</div>;
  if (!signedIn) {
    return (
      <div className="banner">
        <strong>synthetic trace.</strong> This page shows one checked-in fictional run where a
        planned versioned write diverged into a force write. It is not live traffic.{" "}
        {MOCK_REPLAY_LABEL} Cost figures are estimates from published list prices (
        {meta.priceTable.version}), not an invoice.
      </div>
    );
  }
  return (
    <div className="banner">
      <strong>project key.</strong> Lists, diffs, and replay are limited to this key's project.
      {MOCK_REPLAY_LABEL}
    </div>
  );
}

function KeyField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="row"
      onSubmit={(event) => {
        event.preventDefault();
        onChange(draft);
      }}
    >
      <label>
        Project key
        <input
          value={draft}
          autoComplete="off"
          spellCheck={false}
          aria-label="project key"
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <button className="btn" type="submit">
        Use key
      </button>
      {value ? (
        <button
          className="btn ghost"
          type="button"
          onClick={() => {
            setDraft("");
            onChange("");
          }}
        >
          Clear
        </button>
      ) : null}
    </form>
  );
}

function List({
  go,
  selected,
  setSelected,
  signedIn,
  apiKey,
}: {
  go: (href: string) => void;
  selected: string[];
  setSelected: (ids: string[]) => void;
  signedIn: boolean;
  apiKey: string;
}) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [model, setModel] = useState("");
  const [traces, setTraces] = useState<TraceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => {
      if (!signedIn) {
        setTraces(filterSynthetic(q, status, model));
        setError(null);
        return;
      }
      fetchTraces({ q, status, model })
        .then((result) => {
          setTraces(result.traces);
          setError(null);
        })
        .catch((reason: unknown) => setError(message(reason)));
    }, 150);
    return () => clearTimeout(handle);
  }, [q, status, model, signedIn, apiKey]);

  function toggle(id: string) {
    setSelected(
      selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id].slice(-2),
    );
  }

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
      {error ? <p className="error">{error}</p> : null}
      {!traces ? <p className="muted">Loading traces…</p> : null}
      {traces && traces.length === 0 ? <p>No traces match these filters.</p> : null}
      {traces && traces.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Compare</th>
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
                    <input
                      type="checkbox"
                      aria-label={`compare ${trace.name}`}
                      checked={selected.includes(trace.id)}
                      onChange={() => toggle(trace.id)}
                    />
                  </td>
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
      {selected.length > 0 ? (
        <div className="compare">
          <span className="mono">{selected.length} selected for diff</span>
          <button
            className="btn"
            disabled={selected.length !== 2}
            onClick={() => go(`/diff?left=${selected[0]}&right=${selected[1]}`)}
          >
            Diff selected
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Detail({
  id,
  go,
  signedIn,
}: {
  id: string;
  go: (href: string) => void;
  signedIn: boolean;
}) {
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
    if (!signedIn && id === SYNTHETIC_TRACE_ID) {
      const value = { ...SYNTHETIC, dataSource: "synthetic" as const };
      setDetail(value);
      setActive(value.spans.find((span) => span.kind === "llm")?.id ?? value.spans[0]?.id ?? null);
      return;
    }
    if (!signedIn) {
      setError("This trace requires a project key.");
      return;
    }
    fetchTrace(id)
      .then((value) => {
        setDetail(value);
        setActive(
          value.spans.find((span) => span.kind === "llm")?.id ?? value.spans[0]?.id ?? null,
        );
      })
      .catch((reason: unknown) => setError(message(reason)));
  }, [id, signedIn]);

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
      {span ? (
        <SpanPanel
          traceId={detail.trace.id}
          span={span}
          suggestion={detail.suggest[span.id] ?? ""}
          local={!signedIn}
        />
      ) : null}
    </section>
  );
}

function Divergence({ spans }: { spans: SpanPublic[] }) {
  const diverged = spans.find((span) => span.attributes["agentscope.diverged"] === true);
  const planned = spans.find(
    (span) => typeof span.attributes["agentscope.plannedTool"] === "string",
  );
  if (!diverged) return null;
  const plannedTool =
    typeof planned?.attributes["agentscope.plannedTool"] === "string"
      ? planned.attributes["agentscope.plannedTool"]
      : "unknown";
  return (
    <p className="error">
      Diverged at {diverged.toolName ?? diverged.name}. The planned tool was {plannedTool}.
    </p>
  );
}

function SpanPanel({
  traceId,
  span,
  suggestion,
  local,
}: {
  traceId: string;
  span: SpanPublic;
  suggestion: string;
  local: boolean;
}) {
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
      const response = local
        ? await new MockProvider().complete({
            model: span.requestModel ?? span.responseModel ?? "unknown",
            prompt,
          })
        : await replay({ traceId, spanId: span.id, prompt });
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
        <div className="card" style={{ marginTop: 12 }}>
          <span>{MOCK_REPLAY_LABEL}</span>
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

function DiffView({
  search,
  go,
  signedIn,
}: {
  search: string;
  go: (href: string) => void;
  signedIn: boolean;
}) {
  const params = new URLSearchParams(search);
  const left = params.get("left") ?? "";
  const right = params.get("right") ?? "";
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) {
      setError("Diff requires a project key.");
      return;
    }
    if (!left || !right) {
      setError("Choose two traces to diff.");
      return;
    }
    fetchDiff(left, right)
      .then(setDiff)
      .catch((reason: unknown) => setError(message(reason)));
  }, [left, right, signedIn]);

  if (error) return <p className="error">{error}</p>;
  if (!diff) return <p className="muted">Loading diff…</p>;
  return (
    <section>
      <p>
        <a href="/" onClick={(event) => navigate(event, go, "/")}>
          ← traces
        </a>
      </p>
      <h2>Diff</h2>
      <div className="stats">
        <div className="card">
          <span>duration delta</span>
          <strong>{formatDuration(diff.summary.durationDeltaMs)}</strong>
        </div>
        <div className="card">
          <span>input tokens</span>
          <strong>{signed(diff.summary.inputTokenDelta)}</strong>
        </div>
        <div className="card">
          <span>output tokens</span>
          <strong>{signed(diff.summary.outputTokenDelta)}</strong>
        </div>
        <div className="card">
          <span>est. cost delta</span>
          <strong>
            {diff.summary.costDeltaMicroUsd === null
              ? "unpriced"
              : formatCost(diff.summary.costDeltaMicroUsd, true)}
          </strong>
        </div>
      </div>
      <p className="mono">
        {diff.left.name} → {diff.right.name}
      </p>
      {diff.spans.map((span, index) => (
        <article key={`${span.name}-${index}`} className="card" style={{ marginBottom: 10 }}>
          <span>{span.match}</span>
          <strong>
            {span.kind} · {span.name}
          </strong>
          <div className="panel" style={{ marginTop: 8 }}>
            <DiffBlock
              title="input"
              lines={span.inputDiff.lines}
              truncated={span.inputDiff.truncated}
            />
            <DiffBlock
              title="output"
              lines={span.outputDiff.lines}
              truncated={span.outputDiff.truncated}
            />
          </div>
        </article>
      ))}
    </section>
  );
}

function DiffBlock({
  title,
  lines,
  truncated,
}: {
  title: string;
  lines: { type: string; text: string }[];
  truncated: boolean;
}) {
  return (
    <div>
      <p className="mono muted">
        {title}
        {truncated ? " (truncated)" : ""}
      </p>
      {lines.every((line) => line.text.trim() === "") ? (
        <p className="muted">Nothing captured.</p>
      ) : (
        <pre>
          {lines.map((line, index) => (
            <div key={index} className={`diff-line ${line.type}`}>
              {line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  "}
              {line.text}
            </div>
          ))}
        </pre>
      )}
    </div>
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
    search: url.search,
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

function filterSynthetic(q: string, status: string, model: string): TraceSummary[] {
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

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "request failed";
}
