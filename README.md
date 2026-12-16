# AgentScope

AgentScope records an agent run as a trace: every model call, tool call, retrieval, and nested agent, with the inputs and outputs you choose to keep, plus tokens, an estimated cost, and latency. You can scroll the run as a waterfall, diff two runs, and replay one model step with an edited prompt.

It is a small TypeScript SDK and an OpenTelemetry-compatible OTLP/HTTP JSON ingest, stored on your own Cloudflare account. D1 holds trace metadata. R2 holds payloads that are too large for a row. The hosted page at [agentscope.codebyben.dev](https://agentscope.codebyben.dev) is a read-only demo of fictional example traces. It does not show customer traffic, and it does not call a model provider.

## Why

Agent runs fail in the middle of a tool call, or they succeed and still cost more than the last attempt. Logs from the model SDK are a flat list. A trace is the call tree, so you can see which step burned the tokens and which prompt changed between two runs.

Hosted tracing products are convenient and someone else's database. AgentScope is the small version you can run yourself: one Worker, one D1 database, one R2 bucket, and a SDK that does not pull OpenTelemetry into your process unless you already have an OTLP exporter.

## Architecture

```mermaid
flowchart LR
  subgraph app [Your process]
    SDK["@agentscope/sdk"]
    OTEL["Any OTLP/HTTP JSON exporter"]
  end
  Worker["Cloudflare Worker"]
  D1[(D1 metadata)]
  R2[(R2 payloads)]
  UI["Demo UI"]
  Mock["Mock replay"]
  Provider["OpenAI or Anthropic, opt-in"]

  SDK -->|"POST /api/v1/ingest"| Worker
  OTEL -->|"POST /v1/traces"| Worker
  UI --> Worker
  Worker --> D1
  Worker --> R2
  Worker --> Mock
  Worker -.->|"REPLAY_ENABLED and a server-side key"| Provider
```

Spans follow the OpenTelemetry GenAI semantic conventions: `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, and the message attributes `gen_ai.input.messages` / `gen_ai.output.messages`. Tool, retrieval, and agent spans use `execute_tool`, `retrieval`, and `invoke_agent`.

Details and the threat model are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quickstart

Requirements: Node.js 22, pnpm 10.

```bash
pnpm install
pnpm setup:local
pnpm build
pnpm dev:api
```

Open `http://127.0.0.1:8787`. `pnpm dev:api` runs `wrangler dev` against local D1 and R2. It does not need a Cloudflare login. `pnpm setup:local` applies `migrations/` to that local database. The first request inserts the four example traces if they are missing. If the migrations have not been applied, reads fall back to the same examples in memory and the page says the database could not be read.

`pnpm dev:web` is an optional Vite server on `http://127.0.0.1:5173` with `/api` proxied to port 8787, for UI work without rebuilding.

### Ingest a run

Create a project key once the database exists. This prints the key a single time. Remote mode needs `wrangler.deploy.jsonc` from `pnpm setup`.

```bash
node scripts/create-key.mjs --local --name laptop --project support
```

```ts
import { AgentScope, instrumentOpenAI, withSpan } from "@agentscope/sdk";

const scope = new AgentScope({
  endpoint: "http://127.0.0.1:8787",
  apiKey: process.env.AGENTSCOPE_API_KEY!,
  serviceName: "example-support",
});

const trace = scope.trace("Example: support triage", { agentName: "support-triage" });
try {
  await withSpan(
    trace,
    "support-triage",
    { kind: "agent", operation: "invoke_agent" },
    async (agent) => {
      const client = instrumentOpenAI(openai, { parent: agent });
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

`instrumentOpenAI` and `instrumentAnthropic` wrap the `create` methods by shape. They do not import those SDKs. `withSpan` is the generic helper for tools, retrieval, and nested agents. A full sample lives in `packages/sdk/examples/support-agent.ts`.

Call `await trace.end()` or `await scope.flush()`. The SDK does not flush on a timer. Failed exports throw `ExportError` and keep the batch for the next flush. A 400 is not retried.

Content capture is on by default. Pass `captureContent: false` to keep tokens and model ids without prompts or completions. Attribute keys that look like credentials (`api_key`, `token`, `authorization`, …) are redacted before storage.

### OTLP/HTTP

`POST /v1/traces` accepts OTLP/HTTP JSON (`content-type: application/json`) and the same `Authorization: Bearer ask_…` key. Point an existing exporter at the Worker:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://agentscope.codebyben.dev
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer%20ask_...
```

Protobuf (`application/x-protobuf`) is rejected with 415. Use the JSON protocol. The native `POST /api/v1/ingest` body is the shape the SDK sends and is documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Deploy

The Worker name is `agentscope`. The route is the custom domain `agentscope.codebyben.dev`. Resource ids are not committed. `scripts/setup.mjs` creates the D1 database named `agentscope` and the R2 bucket `agentscope-payloads`, writes the database id into gitignored `wrangler.deploy.jsonc`, and applies `migrations/`.

```bash
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
pnpm build
node scripts/setup.mjs --config-out wrangler.deploy.jsonc
pnpm exec wrangler deploy --config wrangler.deploy.jsonc
```

The token needs permission to create and read Workers, D1, and R2. Do not put it in the repo.

GitHub Actions deploys on push to `main` with `cloudflare/wrangler-action` when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set. If either secret is missing, the deploy job logs that and exits successfully. CI (lint, format, types, tests, web build) runs on every push and pull request.

`DEMO_MODE` defaults to `true`. The public UI and unauthenticated reads return only rows marked as demo. Ingest always stores `demo = 0`, and demo rows cannot be overwritten. Set `DEMO_MODE` to `false` only on a hostname you have locked down. That mode shows every stored trace to anyone who can reach the Worker. See [SECURITY.md](SECURITY.md).

Replay uses the mock provider unless you set `REPLAY_ENABLED=true` and `REPLAY_PROVIDER` to `openai` or `anthropic`, and store the provider key with `wrangler secret put`. The browser cannot supply a provider key or a base URL. The public demo never takes that branch.

## Design decisions

- **Two ingest paths, one store.** The SDK speaks a small JSON document. OTLP/JSON is translated into the same span rows, so a waterfall does not care which client produced the run.
- **Metadata in D1, bulky text in R2.** Inputs and outputs under 4 KiB stay on the span row so the demo traces need no objects. Larger JSON goes to R2 under a key the server builds from ids. Clients do not choose object keys.
- **Cost is an estimate frozen at ingest.** `packages/core/src/cost.ts` lists standard published prices copied on 2026-12-16 (not batch, not flex). Unknown models stay unpriced. The UI says so. This is not an invoice.
- **Demo data is code, not a claim.** Four fictional runs ship in `packages/core/src/demo.ts` and are inserted on read if they are missing. Names start with "Example:". The banner says they are not live traffic.
- **Replay is a provider interface.** `MockProvider` is deterministic and the default. Real providers are opt-in, server-side, and fixed to the vendor URL. The edited prompt is the only client input. The model stays the one recorded on the span.
- **The public limiter is per isolate.** It is real, and it is not a global firewall. Put a Cloudflare rate limiting rule in front of a public hostname if you need an account-wide cap. The numbers are 120 reads, 20 replays, and 60 ingests per minute.

## Roadmap

- OTLP protobuf, which the JSON endpoint already refuses clearly.
- Delete replaced R2 objects when a span payload shrinks back under the inline limit.
- A private UI session so `DEMO_MODE=false` is not "the whole database is public."
- More of the GenAI conventions (evaluations, embeddings as a first-class breakdown).
- A global rate limit binding once it can be declared without a dashboard-only step.

## Project layout

| Path                | What it is                                                 |
| ------------------- | ---------------------------------------------------------- |
| `packages/core`     | Span model, OTLP/JSON parser, cost table, diff, validation |
| `packages/sdk`      | `AgentScope`, `withSpan`, OpenAI and Anthropic helpers     |
| `apps/worker`       | Hono API on the Worker                                     |
| `apps/web`          | The trace list, waterfall, diff, and replay UI             |
| `migrations/`       | D1 schema                                                  |
| `scripts/setup.mjs` | Create D1 and R2, apply migrations, no ids in git          |

## License

MIT. See [LICENSE](LICENSE).
