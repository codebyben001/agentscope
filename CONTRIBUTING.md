# Contributing

AgentScope is a pnpm workspace. Node.js 22 is required (`engine-strict` is on).

```bash
pnpm install
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

`pnpm typecheck` regenerates `apps/worker/worker-configuration.d.ts` from `wrangler.jsonc` and then runs `tsc` with `strict` and `verbatimModuleSyntax`. Do not hand-write an `Env` interface. Do not commit the generated file or `wrangler.deploy.jsonc`.

## Conventions

- TypeScript only. The SDK stays free of runtime dependencies so it can sit next to an existing model client.
- Validate at the edge with the schemas in `packages/core`. Do not trust a field because the UI sent it.
- Parameterized SQL only. If you add a `LIKE` filter, escape `\`, `%`, and `_`.
- Tests should assert a behavior: a price, a rejected field, a hidden trace, a replay that cannot leave the mock. A test that only checks a function returns an object is not worth adding.
- Conventional commits, two short phrases. Example: `feat: record cache-read tokens on llm spans`.
- Do not commit secrets, `.dev.vars`, or Cloudflare resource ids.
- Do not invent usage numbers, user counts, or uptime in the UI or the README. Cost figures stay labeled as list-price estimates.

## Local demo

`pnpm dev:api` runs the Worker locally on port 8787 (`wrangler dev`, no Cloudflare login). Run `pnpm setup:local` first so D1 has the schema, and `pnpm build` so the UI assets exist. `pnpm dev:web` is the Vite dev server with `/api` proxied to that port.

## Pull requests

Run the same commands CI runs. CI is `.github/workflows/ci.yml`. The deploy workflow does not run on pull requests. If you change `wrangler.jsonc` bindings, run `pnpm typecheck` so the generated types match.

If you change the price table, change `PRICE_TABLE_VERSION` and the comment that says which public page the numbers came from. Unknown models should stay unpriced.
