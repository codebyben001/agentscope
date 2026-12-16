import { MockProvider, MemoryRateLimiter } from "@agentscope/core";
import { createApp, type AppConfig } from "./app.js";
import { securityHeaders } from "./headers.js";
import { MemoryTraceStore } from "./memory-store.js";
import { MemoryPayloadStore, R2PayloadStore } from "./payloads.js";
import { AnthropicProvider, OpenAIProvider } from "./providers.js";
import { d1Sql } from "./sql.js";
import { SqlTraceStore } from "./sql-store.js";

const limiter = new MemoryRateLimiter({ read: 120, replay: 20, ingest: 60 });

export interface ReplaySecrets {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

function appFor(env: Env) {
  const secrets = readSecrets(env);
  const config: AppConfig = {
    demoMode: String(env.DEMO_MODE) !== "false",
    replayEnabled: String(env.REPLAY_ENABLED) === "true",
    replayProviderId: parseProvider(env.REPLAY_PROVIDER),
  };
  const providers: Record<string, MockProvider | OpenAIProvider | AnthropicProvider> = {
    mock: new MockProvider(),
  };
  if (secrets.OPENAI_API_KEY) providers.openai = new OpenAIProvider(secrets.OPENAI_API_KEY);
  if (secrets.ANTHROPIC_API_KEY)
    providers.anthropic = new AnthropicProvider(secrets.ANTHROPIC_API_KEY);
  return createApp({
    store: new SqlTraceStore(d1Sql(env.DB), new R2PayloadStore(env.PAYLOADS)),
    fallback: new MemoryTraceStore(new MemoryPayloadStore()),
    config,
    providers,
    limiter,
  });
}

function parseProvider(value: string | undefined): AppConfig["replayProviderId"] {
  if (value === "openai" || value === "anthropic" || value === "mock") return value;
  return "mock";
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/v1/")) {
      return appFor(env).fetch(request);
    }
    return serveAsset(request, env);
  },
} satisfies ExportedHandler<Env>;

async function serveAsset(request: Request, env: Env): Promise<Response> {
  if (!env.ASSETS) return text("not found", 404);
  let response = await env.ASSETS.fetch(request);
  if (response.status === 404 && request.method === "GET") {
    const indexUrl = new URL(request.url);
    indexUrl.pathname = "/index.html";
    response = await env.ASSETS.fetch(new Request(indexUrl, request));
  }
  const headers = new Headers(response.headers);
  securityHeaders(headers);
  const path = new URL(request.url).pathname;
  if (path === "/" || path.endsWith(".html") || !path.includes("."))
    headers.set("cache-control", "no-cache");
  return new Response(response.body, { status: response.status, headers });
}

function readSecrets(env: Env): ReplaySecrets {
  const openai = secret(env, "OPENAI_API_KEY");
  const anthropic = secret(env, "ANTHROPIC_API_KEY");
  return {
    ...(openai ? { OPENAI_API_KEY: openai } : {}),
    ...(anthropic ? { ANTHROPIC_API_KEY: anthropic } : {}),
  };
}

function secret(env: Env, key: string): string | undefined {
  const value = (env as Env & Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function text(body: string, status: number): Response {
  const headers = new Headers({ "content-type": "text/plain; charset=utf-8" });
  securityHeaders(headers);
  return new Response(body, { status, headers });
}
