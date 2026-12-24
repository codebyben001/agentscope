# AgentScope

## In the release path

This tool has one job on the [release path](https://codebyben.dev/path): Show the diverged write. Before it: Foundry stops when review rejects required text. After it: PlugKit reads what the tool actually returns. The samples are scripted. No live model was scored. The combined command is `node catalog/release-path.mjs` in the codebyben.dev repository.

The public trace is synthetic. Replay reruns one model step only.

The active product is one skill from [codebyben001/codebyben.dev](https://github.com/codebyben001/codebyben.dev). For a new task, use Inspect from the [site install page](https://codebyben.dev/plugin). That skill reads a local authorized trace. It never starts this repository, uploads the user’s work here, or requires this checkout. New installs use CodeByBen 2.0.0. Start a fresh session and check that one CodeByBen skill is enabled. If you see an older copy, save your edits before disabling it.

The page at [agentscope.codebyben.dev](https://agentscope.codebyben.dev) is a synthetic exhibit. It shows one checked-in trace, uses browser-local mock replay, and does not read a project key.

Source stays at [github.com/codebyben001/agentscope](https://github.com/codebyben001/agentscope).

## Scope

The public page reads only the checked-in synthetic trace at `/traces/d17e0000d17e0000d17e0000d17e0000`. That run plans `write_if_version` and then diverges by calling `force_write`, which fails. The exhibit shows the planned call, the observed call, the error, and that the effect remains unknown. Replay is mock. No tool is rerun.

In demo mode the Worker keeps `GET /api/health` and `GET /api/meta`. Project trace reads, diff, replay, `POST /api/v1/ingest` and `POST /v1/traces` return JSON `403` `{ "error": "demo-only" }` before the store, credentials or a provider is used. The hosted exhibit never accepts the local skill's traces.

`GET /api/meta` is public. Its `deployedCommit` field is the git commit the Worker was deployed from. A local `wrangler dev` reports `local`. Production metadata reports `demoMode: true`, synthetic data and mock replay.

## Why

Agent runs fail in the middle of a tool call, or they succeed and still cost more than the last attempt. A trace is the call tree, so you can see which step diverged and which step burned the tokens.

A self-hosted Worker can still use D1 for trace metadata and R2 for payloads that are too large for a row. That path is for an instance you operate, not for the public exhibit.

## Architecture

```mermaid
flowchart LR
  subgraph skill [Local skill]
    Inspect["Inspect"]
  end
  subgraph host [Your process]
    SDK["workspace SDK"]
    OTEL["Any OTLP/HTTP JSON exporter"]
  end
  Worker["Self-hosted Worker"]
  D1[(D1 metadata)]
  R2[(R2 payloads)]
  UI["Synthetic exhibit"]
  Mock["Mock replay"]

  Inspect -->|"local authorized trace"| Inspect
  SDK -->|"POST /api/v1/ingest"| Worker
  OTEL -->|"POST /v1/traces"| Worker
  UI --> Mock
  Worker --> D1
  Worker --> R2
  Worker --> Mock
```

Spans follow the OpenTelemetry GenAI semantic conventions: `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, and `gen_ai.input.messages` / `gen_ai.output.messages`. Tool, retrieval, and agent spans use `execute_tool`, `retrieval`, and `invoke_agent`.

Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Reproduce the example

```bash
pnpm install --frozen-lockfile
pnpm fixture
```

```
traceId: d17e0000d17e0000d17e0000d17e0000
name: Synthetic: delayed retry overwrote newer state
status: error
diverged: force_write
planned: write_if_version
spans: 5
path: /traces/d17e0000d17e0000d17e0000d17e0000
```

Requirements: Node.js 22 and pnpm 10.

```bash
pnpm install
pnpm setup:local
pnpm build
pnpm dev:api
```

Open `http://127.0.0.1:8787/traces/d17e0000d17e0000d17e0000d17e0000`. `pnpm dev:api` runs `wrangler dev` against local D1 and R2. It does not need a Cloudflare login. `pnpm setup:local` applies `migrations/` to that local database.

`pnpm dev:web` is a Vite server on `http://127.0.0.1:5173` with `/api` proxied to port 8787. The default page stays on the synthetic exhibit.

## Existing integrations

The SDK remains available for independent self-hosted use. Create a project key on a Worker you operate. The script prints the key once. Remote mode needs `wrangler.deploy.jsonc` from `pnpm setup`. `DEMO_MODE` must be `false` on that host.

The default `pnpm build` never reads a project key. To use the authenticated UI, build with `VITE_PRIVATE_UI=true` (`pnpm build:private`) and run that host with `DEMO_MODE=false`. Missing metadata, a failed metadata request, or demo mode still shows the synthetic exhibit.

```bash
node scripts/create-key.mjs --local --name laptop --project support
```

```ts
import { AgentScope, instrumentOpenAI, withSpan } from "./packages/sdk/src/index.ts";

const scope = new AgentScope({
  endpoint: "http://127.0.0.1:8787",
  apiKey: process.env.AGENTSCOPE_API_KEY!,
  serviceName: "example-support",
  captureContent: true,
});

const trace = scope.trace("support triage", { agentName: "support-triage" });
try {
  await withSpan(
    trace,
    "support-triage",
    { kind: "agent", operation: "invoke_agent" },
    async (agent) => {
      const client = instrumentOpenAI(openai, { parent: agent, captureContent: true });
      await client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Order 1042 arrived damaged." }],
      });
    },
  );
} finally {
  await trace.end();
}
```

`instrumentOpenAI` and `instrumentAnthropic` wrap `create` by shape. They do not import those SDKs. `withSpan` covers tools, retrieval, and nested agents. `packages/sdk/examples/support-agent.ts` leaves capture off.

Call `await trace.end()` or `await scope.flush()`. The SDK does not flush on a timer. Failed exports throw `ExportError` and keep the batch for the next flush. A 400 is not retried. Attribute keys that look like credentials (`api_key`, `token`, `authorization`) are redacted before storage.

On a non-demo host, `GET /api/traces`, `GET /api/traces/:id`, `GET /api/diff`, and `POST /api/replay` require a bearer project key. Each key sees only its own project. A trace from another project is a 404 on read, diff, and replay. Ingest uses the same key and the same project boundary.

Content capture is off unless you pass `captureContent: true`. Replay does not rerun tools. Whenever the server is in demo mode, replay on the exhibit is the mock provider. The label is `Mock replay. Model step only; tools are not rerun.`

### OTLP/HTTP

On a self-hosted non-demo Worker, `POST /v1/traces` accepts OTLP/HTTP JSON (`content-type: application/json`) and the same bearer key.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:8787
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer%20$AGENTSCOPE_API_KEY
```

Protobuf (`application/x-protobuf`) is rejected with 415. The native `POST /api/v1/ingest` body is the shape the SDK sends. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The hosted exhibit does not accept these traces.

## Deploy

The Worker name is `agentscope`. The route is the custom domain `agentscope.codebyben.dev`. Resource ids are not committed. `scripts/setup.mjs` creates the D1 database named `agentscope` and the R2 bucket `agentscope-payloads`, writes the database id into gitignored `wrangler.deploy.jsonc`, and applies `migrations/`.

Workers Builds publishes main. `GET /api/meta` returns the deployed git SHA in `deployedCommit`. CI runs lint, format, types, tests, and the web build on every push and pull request.

`DEMO_MODE` defaults to `true`. Missing mode fails closed into demo mode. In that mode the browser shows the synthetic trace and replay stays on the mock provider. Set `DEMO_MODE` to `false` only on a host where every API key holder should use the configured replay provider. The authenticated browser UI stays behind `VITE_PRIVATE_UI=true`. See [SECURITY.md](SECURITY.md).

A real provider runs only when the instance is not in demo mode, `REPLAY_ENABLED` is `true`, `REPLAY_PROVIDER` is `openai` or `anthropic`, and the key is a Worker secret. The browser cannot supply a provider key or a base URL. Demo mode never constructs those provider clients. The replay label remains `Mock replay. Model step only; tools are not rerun.`

## Design decisions

- **Two ingest paths, one store.** The SDK speaks a small JSON document. OTLP/JSON is translated into the same span rows. Demo mode rejects both paths.
- **Metadata in D1, bulky text in R2.** Inputs and outputs under 4 KiB stay on the span row. Larger JSON goes to R2 under a key the server builds from ids.
- **Cost is an estimate frozen at ingest.** `packages/core/src/cost.ts` lists standard published prices copied on 2026-12-16. Unknown models stay unpriced. This is not an invoice.
- **The public trace is code.** `packages/core/src/demo.ts` is the only synthetic run. The public exhibit never reads a project key or project rows.
- **Replay is one model step.** `MockProvider` is deterministic. It does not call tools. Real providers are opt-in, server-side, and fixed to the vendor URL.
- **The limiter is per isolate and per project.** It is not a global firewall. Put a Cloudflare rate limiting rule in front of a public hostname if you need an account-wide cap. Authenticated reads allow 120 per minute, replays 20, ingests 60.

## Project layout

| Path                  | What it is                                                        |
| --------------------- | ----------------------------------------------------------------- |
| `packages/core`       | Span model, OTLP/JSON parser, cost table, diff, synthetic trace   |
| `packages/sdk`        | `AgentScope`, `withSpan`, OpenAI and Anthropic helpers            |
| `apps/worker`         | Hono API on the Worker                                            |
| `apps/web`            | Synthetic exhibit UI; private build adds authenticated project UI |
| `migrations/`         | D1 schema                                                         |
| `scripts/setup.mjs`   | Create D1 and R2, apply migrations, no ids in git                 |
| `scripts/fixture.mjs` | Print the synthetic trace report                                  |

## License

MIT. See [LICENSE](LICENSE).
