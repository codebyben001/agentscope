# Security

## Reporting

Report a vulnerability through GitHub private vulnerability reporting on this repository, or through the contact listed on [codebyben.dev](https://codebyben.dev). Please include a request that demonstrates the issue. Do not open a public issue for an unfixed vulnerability.

## What this project stores

Traces can contain prompts, completions, tool arguments, and retrieved documents when capture is enabled. Capture is off unless `captureContent` is `true`. Attribute names that look like credentials are replaced with `[redacted]` before a row is written. The SDK does not put the ingest key in the JSON body. Server logs record ids and status, not prompts or the `Authorization` header.

API keys are random (`ask_` plus 32 bytes) and stored as SHA-256. The create-key script prints the secret once. Treat a key like a password: it can write traces for its project.

## Demo mode

The committed `wrangler.jsonc` sets `DEMO_MODE` to `true`. The public page shows one checked-in synthetic trace and does not read project rows. `GET /api/traces`, `GET /api/traces/:id`, `GET /api/diff`, and `POST /api/replay` require a project key and return only that project's rows. A client cannot mark a row as demo or overwrite the reserved synthetic id. Replay on the public page uses the mock provider. The mock does not call the network and does not rerun tools.

`DEMO_MODE=false` still requires a project key for reads. It allows the configured replay provider when `REPLAY_ENABLED` is `true`. Use that only on a host you control. The public exhibit build does not read or send a project key. The authenticated UI is available only when the web app is built with `VITE_PRIVATE_UI=true`.

## Replay

The replay body cannot select a provider, a URL, or a key. Real provider calls exist only when `REPLAY_ENABLED=true` and a Worker secret (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`) is present, and they post to the vendor's fixed HTTPS endpoint. Upstream error bodies are discarded so a prompt is not reflected back in an error string. The public configuration ships with `REPLAY_ENABLED` false.

Replay spends the operator's provider budget when it is enabled. Leave it off on any hostname you do not consider private, and rate limit it.

## Limits

- Request bodies are capped at 1 MiB. `Content-Length` is checked before the body is read.
- Span payloads over 256 KiB are rejected. Inline storage stops at 4 KiB.
- JSON depth and node count are capped.
- Timestamps outside a wide but finite window are rejected.
- Public routes are rate limited inside the isolate. That stops a hot loop on one isolate. It is not a global control. Add a Cloudflare rate limiting rule or WAF custom rule on a public hostname if you need one.
- Security headers: `content-security-policy` (scripts from the same origin only; style attributes are allowed so the waterfall can position bars), `x-frame-options: DENY`, `nosniff`, `referrer-policy: no-referrer`.
- API responses are `cache-control: no-store`.
- SQL uses bound parameters. `LIKE` patterns escape wildcard characters.

## What is intentionally out of scope

- Protobuf OTLP is not parsed. The endpoint returns 415 rather than guessing.
- The per-isolate limiter will not stop a client that reaches many isolates. Say so when you threat-model a public deploy, and put a edge rate limit in front.
- Replaced R2 objects are not deleted yet. Old payload bytes can remain under the same key prefix until a later change removes them. They are not addressable from the UI.
- There is no multi-tenant public read of private projects. A key reads and writes only through ingest. The public exhibit UI does not accept a key, so a pasted browser key is not a feature of the hosted page.

## Secrets

No tokens, account ids, or database ids belong in git. `scripts/setup.mjs` writes the D1 id to `wrangler.deploy.jsonc`, which is gitignored. Provider keys are Worker secrets, not `[vars]`.
