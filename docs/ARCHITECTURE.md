# Architecture

AgentScope is a monorepo. `packages/core` is pure TypeScript: the span model, validation, OTLP/JSON translation, cost estimates, line diff, and the fictional demo traces. `packages/sdk` is a zero-runtime-dependency client. `apps/worker` is the Hono application deployed as a Cloudflare Worker. `apps/web` is a Vite React UI built into static assets and served by the same Worker.

## Request paths

| Method and path              | Auth           | What it does                                                                 |
| ---------------------------- | -------------- | ---------------------------------------------------------------------------- |
| `GET /api/health`            | none           | `{ ok: true }`                                                               |
| `GET /api/meta`              | none           | Demo mode, data source, replay provider id, price-table version              |
| `GET /api/traces`            | none           | Trace list. In demo mode, only `demo = 1`                                    |
| `GET /api/traces/:id`        | none           | Trace, spans, token/cost breakdown, suggested replay prompts                 |
| `GET /api/diff?left=&right=` | none           | Aligns spans by kind, name, and occurrence, then line-diffs input and output |
| `POST /api/replay`           | none           | Re-runs one LLM span's prompt through the configured provider                |
| `POST /api/v1/ingest`        | `Bearer ask_…` | Native batch from the SDK                                                    |
| `POST /v1/traces`            | `Bearer ask_…` | OTLP/HTTP JSON                                                               |

Unauthenticated routes are rate limited per isolate by `CF-Connecting-IP` (120 reads/min, 20 replays/min). Ingest is limited per project (60/min). Missing `CF-Connecting-IP` shares the bucket `unknown`, which is stricter, not more open. API responses send `cache-control: no-store`.

When `DEMO_MODE` is not `"false"`, reads filter to `demo = 1`. A trace id that exists but is not a demo row returns 404, the same as an unknown id. `DEMO_MODE=false` returns every row. That is a single-tenant private mode and must not be exposed on a public hostname.

If D1 throws, reads fall back to the in-memory copy of the example traces and the JSON includes `"dataSource": "embedded"`. Ingest does not fall back. A failed write is 503, not a silent success.

## Storage

`migrations/0001_init.sql` creates `projects`, `api_keys`, `traces`, and `spans`.

API keys are stored as SHA-256 hex plus a short prefix. The raw key is printed once by `scripts/create-key.mjs` and is never written to D1. Lookup hashes the bearer token and selects on `key_hash`. Revoked keys (`revoked_at` not null) fail closed.

Ingest is idempotent on `(trace_id, span_id)`. A second batch replaces the span and recomputes the trace aggregate: status is `error` if any span failed, token totals are sums, and cost is the sum of priced spans. `cost_complete` is false when an LLM span has tokens but no price-table match. Demo rows reject further writes with 409. A trace id owned by another project also returns 409. The client cannot set `demo`; the native schema rejects unknown fields, and the write path passes `demo = false`.

Payloads of 4 KiB or less are JSON in `input_inline` / `output_inline`. Larger payloads, up to 256 KiB each, are `put` to R2 at `p/{projectId}/{traceId}/{spanId}/input|output`. The key is built from validated ids. Replacing a large payload leaves the previous object in the bucket until a later cleanup. That is recorded in the roadmap.

The request body is capped at 1 MiB and is refused from `Content-Length` before it is buffered. JSON values are walked for depth and node count so a small body cannot be a deep nest.

## OTLP mapping

OTLP/HTTP JSON uses `resourceSpans[].scopeSpans[].spans[]` (and the legacy `instrumentationLibrarySpans` name). `traceId` and `spanId` are 16-byte and 8-byte hex, or standard base64 of that width. `startTimeUnixNano` is converted with `BigInt` so values past `2^53` do not lose low digits.

| GenAI attribute                                            | Column                       |
| ---------------------------------------------------------- | ---------------------------- |
| `gen_ai.operation.name`                                    | `operation`, and the UI kind |
| `gen_ai.provider.name`                                     | `provider`                   |
| `gen_ai.request.model` / `gen_ai.response.model`           | model columns                |
| `gen_ai.usage.input_tokens` / `output_tokens`              | token columns                |
| `gen_ai.usage.cache_read.input_tokens`                     | `cache_read_tokens`          |
| `gen_ai.usage.reasoning.output_tokens`                     | `reasoning_tokens`           |
| `gen_ai.response.finish_reasons`                           | `finish_reasons`             |
| `gen_ai.tool.name`                                         | `tool_name`                  |
| `gen_ai.agent.name`                                        | `agent_name`                 |
| `gen_ai.input.messages`, tool arguments, retrieval query   | span input                   |
| `gen_ai.output.messages`, tool result, retrieval documents | span output                  |
| resource `service.name`                                    | `service_name`               |

Operation to kind: `chat`, `text_completion`, `embeddings`, `generate_content`, `realtime_inference`, and `fetch_response` are `llm`. `execute_tool` is `tool`. `retrieval` is `retrieval`. `invoke_agent`, `create_agent`, `invoke_workflow`, `invoke_runner`, and `plan` are `agent`. Anything else is `internal`.

Older event names (`gen_ai.content.prompt`, `gen_ai.choice`) are used only when the message attributes are absent. Large message attributes are removed from the stored attribute bag so the row stays small. Invalid spans are counted in `partialSuccess.rejectedSpans`. If none are valid, the request is 400.

Status code `2` / `ERROR` is `error`. Code `1` / `OK` is `ok`.

## Native ingest body

```json
{
  "traces": [
    {
      "traceId": "32 lowercase hex chars",
      "name": "support triage",
      "serviceName": "example-support",
      "agentName": "support-triage",
      "conversationId": "conv_example",
      "spans": [
        {
          "spanId": "16 hex chars",
          "parentSpanId": null,
          "name": "chat gpt-4o-mini",
          "kind": "llm",
          "operation": "chat",
          "status": "ok",
          "provider": "openai",
          "requestModel": "gpt-4o-mini",
          "startedAt": 1764604800000,
          "endedAt": 1764604801500,
          "inputTokens": 800,
          "outputTokens": 120,
          "input": {},
          "output": {}
        }
      ]
    }
  ]
}
```

Timestamps are unix milliseconds, not before 2020-01-01 and not more than 24 hours in the future. At most 20 traces and 200 spans per trace. Attribute values are scalars. `input` and `output` are bounded JSON.

## Cost

`estimateCost` looks up a model id, then the longest `id-` or `id@` prefix, so `gpt-4o-mini-2024-07-18` matches `gpt-4o-mini` rather than `gpt-4o`. Prices are USD per million tokens. The stored integer is micro-USD (`tokens * dollars_per_million`, rounded). Cache-read tokens are billed at the table's cache rate when one exists, and the spec's rule that cache reads are included in `input_tokens` is what the subtraction implements. Claude Haiku 5.5 uses the published over-100k rates when input tokens cross that line. Models not in the table produce `null` and `costComplete = false`.

The version string is `2026-12-16`. Update `packages/core/src/cost.ts` when you want newer list prices. Do not treat stored numbers as a bill.

## Replay

`parseReplayCommand` accepts only `traceId`, `spanId`, `prompt`, and optional `system`. A provider name, URL, or API key in the body is a 400.

The span must be kind `llm` and must have a model. The server chooses the provider:

- demo mode, or `REPLAY_ENABLED` not `"true"`: `MockProvider`
- otherwise `REPLAY_PROVIDER` of `openai` or `anthropic`, which must have been constructed with a Worker secret

`OpenAIProvider` posts only to `https://api.openai.com/v1/chat/completions`. `AnthropicProvider` posts only to `https://api.anthropic.com/v1/messages`. Failures return the status code and not the upstream body, which can echo the prompt. The mock completion quotes the edited prompt and a non-cryptographic fingerprint so the UI can show that the edit was what ran.

## UI

The Worker sets `assets.run_worker_first` so API routes hit Hono and every other GET is an asset, with `index.html` as the SPA fallback. Security headers, including a strict `content-security-policy` without `unsafe-inline` scripts, are applied to both.

The list filters by name, agent, service, status, and model. The model filter is a substring match with `%` and `_` escaped. The waterfall places each span by `(start - traceStart) / duration`. Diff alignment is kind + name + sibling index, not a fuzzy tree edit, so repeated tool calls of the same name pair in order.

## Local development and tests

Vitest runs in Node. The HTTP tests build the Hono app on `MemoryTraceStore`. A second suite applies `migrations/0001_init.sql` to `node:sqlite` and runs `SqlTraceStore`, including the R2-sized payload path via an in-memory payload store. The Worker entrypoint is the only place that touches D1 and R2 bindings.

`wrangler.jsonc` omits `database_id` on purpose. `scripts/setup.mjs` resolves or creates the database through the Cloudflare API and writes `wrangler.deploy.jsonc`, which is gitignored. Deploy that file. Do not commit the id.
