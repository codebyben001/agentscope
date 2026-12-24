import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@agentscope/core";
import { R2PayloadStore, type PayloadStore } from "../src/payloads.js";
import { d1Sql, type Sql } from "../src/sql.js";
import { SqlTraceStore } from "../src/sql-store.js";

const require = createRequire(import.meta.url);
const { getPlatformProxy } = require("wrangler") as {
  getPlatformProxy: (options: {
    configPath: string;
    persist: { path: string };
    remoteBindings: boolean;
  }) => Promise<{
    env: { DB: D1Database; PAYLOADS: R2Bucket };
    dispose: () => Promise<void>;
  }>;
};

const TRACE_ID = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const SPAN_ID = "bbbbbbbbbbbbbbbb";
const START = Date.UTC(2026, 11, 12);

class FailingPayloadStore implements PayloadStore {
  puts = 0;
  constructor(
    private readonly inner: PayloadStore,
    private readonly failOnPut: number,
  ) {}

  async put(key: string, body: string): Promise<void> {
    this.puts += 1;
    if (this.puts === this.failOnPut) throw new Error("r2 put failed");
    await this.inner.put(key, body);
  }

  get(key: string): Promise<string | null> {
    return this.inner.get(key);
  }
}

class DelayedPayloadStore implements PayloadStore {
  constructor(
    private readonly inner: PayloadStore,
    private readonly delayMs: number,
  ) {}

  async put(key: string, body: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    await this.inner.put(key, body);
  }

  get(key: string): Promise<string | null> {
    return this.inner.get(key);
  }
}

function bigTrace(name: string, inputMark: string, outputMark: string) {
  return {
    traceId: TRACE_ID,
    name,
    serviceName: null,
    agentName: null,
    conversationId: null,
    spans: [
      {
        spanId: SPAN_ID,
        parentSpanId: null,
        name: "chat",
        kind: "llm" as const,
        operation: "chat",
        status: "ok" as const,
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: null,
        startedAt: START,
        endedAt: START + 40,
        inputTokens: 8,
        outputTokens: 2,
        cacheReadTokens: null,
        reasoningTokens: null,
        finishReasons: [],
        toolName: null,
        agentName: null,
        errorMessage: null,
        attributes: {},
        input: { text: `${inputMark}:${"i".repeat(5000)}` },
        output: { text: `${outputMark}:${"o".repeat(5000)}` },
      },
    ],
  };
}

async function applyMigrations(db: D1Database): Promise<void> {
  const sql = readFileSync("migrations/0001_init.sql", "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  for (const statement of sql
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)) {
    await db.prepare(statement).run();
  }
  await db.prepare("ALTER TABLE traces ADD COLUMN published INTEGER NOT NULL DEFAULT 1").run();
}

async function withStore(
  run: (store: SqlTraceStore, payloads: PayloadStore) => Promise<void>,
  payloads?: PayloadStore,
): Promise<void> {
  const persist = mkdtempSync(join(tmpdir(), "agentscope-pub-"));
  const proxy = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: { path: persist },
    remoteBindings: false,
  });
  try {
    await applyMigrations(proxy.env.DB);
    const storePayloads = payloads ?? new R2PayloadStore(proxy.env.PAYLOADS);
    const store = new SqlTraceStore(d1Sql(proxy.env.DB), storePayloads);
    await store.insertApiKey({
      id: "key_pub",
      projectId: "proj_pub",
      projectName: "pub",
      name: "pub",
      prefix: "ask_pub",
      hash: await sha256Hex(`ask_${"p".repeat(40)}`),
      createdAt: 1,
    });
    await store.insertApiKey({
      id: "key_other",
      projectId: "proj_other",
      projectName: "other",
      name: "other",
      prefix: "ask_other",
      hash: await sha256Hex(`ask_${"q".repeat(40)}`),
      createdAt: 1,
    });
    await run(store, storePayloads);
  } finally {
    await proxy.dispose();
    rmSync(persist, { recursive: true, force: true });
  }
}

describe("atomic ingest publication", () => {
  it("hides a failed initial ingest and keeps the prior version after a failed replacement", async () => {
    const persist = mkdtempSync(join(tmpdir(), "agentscope-pub-"));
    const proxy = await getPlatformProxy({
      configPath: "wrangler.jsonc",
      persist: { path: persist },
      remoteBindings: false,
    });
    try {
      await applyMigrations(proxy.env.DB);
      const inner = new R2PayloadStore(proxy.env.PAYLOADS);
      const failing = new FailingPayloadStore(inner, 1);
      const store = new SqlTraceStore(d1Sql(proxy.env.DB), failing);
      await store.insertApiKey({
        id: "key_pub",
        projectId: "proj_pub",
        projectName: "pub",
        name: "pub",
        prefix: "ask_pub",
        hash: await sha256Hex(`ask_${"p".repeat(40)}`),
        createdAt: 1,
      });
      await expect(
        store.ingest("proj_pub", [bigTrace("first", "IN1", "OUT1")], false),
      ).rejects.toThrow(/r2 put failed/);
      expect(await store.get(TRACE_ID, "proj_pub")).toBeNull();
      expect((await store.list({ projectId: "proj_pub", limit: 10 })).traces).toEqual([]);

      failing.puts = 0;
      const ok = new SqlTraceStore(d1Sql(proxy.env.DB), inner);
      await ok.ingest("proj_pub", [bigTrace("stable", "IN1", "OUT1")], false);
      const before = await ok.get(TRACE_ID, "proj_pub");
      expect(before?.trace.name).toBe("stable");
      expect((before?.spans[0]?.input as { text: string }).text.startsWith("IN1")).toBe(true);
      expect((before?.spans[0]?.output as { text: string }).text.startsWith("OUT1")).toBe(true);

      const replaceFail = new FailingPayloadStore(inner, 2);
      const replacing = new SqlTraceStore(d1Sql(proxy.env.DB), replaceFail);
      await expect(
        replacing.ingest("proj_pub", [bigTrace("replaced", "IN2", "OUT2")], false),
      ).rejects.toThrow(/r2 put failed/);
      const after = await ok.get(TRACE_ID, "proj_pub");
      expect(after?.trace.name).toBe("stable");
      expect((after?.spans[0]?.input as { text: string }).text.startsWith("IN1")).toBe(true);
      expect((after?.spans[0]?.output as { text: string }).text.startsWith("OUT1")).toBe(true);
      expect(await ok.get(TRACE_ID, "proj_other")).toBeNull();
    } finally {
      await proxy.dispose();
      rmSync(persist, { recursive: true, force: true });
    }
  });

  it("keeps concurrent same-owner replacements on one complete version", async () => {
    await withStore(async (store) => {
      await store.ingest("proj_pub", [bigTrace("base", "IN0", "OUT0")], false);
    });
    const persist = mkdtempSync(join(tmpdir(), "agentscope-pub-"));
    const proxy = await getPlatformProxy({
      configPath: "wrangler.jsonc",
      persist: { path: persist },
      remoteBindings: false,
    });
    try {
      await applyMigrations(proxy.env.DB);
      const delayed = new DelayedPayloadStore(new R2PayloadStore(proxy.env.PAYLOADS), 60);
      const left = new SqlTraceStore(d1Sql(proxy.env.DB), delayed);
      const right = new SqlTraceStore(d1Sql(proxy.env.DB), delayed);
      await left.insertApiKey({
        id: "key_pub",
        projectId: "proj_pub",
        projectName: "pub",
        name: "pub",
        prefix: "ask_pub",
        hash: await sha256Hex(`ask_${"p".repeat(40)}`),
        createdAt: 1,
      });
      await left.ingest("proj_pub", [bigTrace("base", "IN0", "OUT0")], false);
      await Promise.all([
        left.ingest("proj_pub", [bigTrace("left", "INL", "OUTL")], false),
        right.ingest("proj_pub", [bigTrace("right", "INR", "OUTR")], false),
      ]);
      const view = await left.get(TRACE_ID, "proj_pub");
      const input = (view?.spans[0]?.input as { text: string }).text;
      const output = (view?.spans[0]?.output as { text: string }).text;
      if (view?.trace.name === "left") {
        expect(input.startsWith("INL")).toBe(true);
        expect(output.startsWith("OUTL")).toBe(true);
      } else {
        expect(view?.trace.name).toBe("right");
        expect(input.startsWith("INR")).toBe(true);
        expect(output.startsWith("OUTR")).toBe(true);
      }
      expect(await left.get(TRACE_ID, "proj_other")).toBeNull();
    } finally {
      await proxy.dispose();
      rmSync(persist, { recursive: true, force: true });
    }
  });

  it("does not mix an old summary with newly published spans", async () => {
    const persist = mkdtempSync(join(tmpdir(), "agentscope-pub-"));
    const proxy = await getPlatformProxy({
      configPath: "wrangler.jsonc",
      persist: { path: persist },
      remoteBindings: false,
    });
    try {
      await applyMigrations(proxy.env.DB);
      const payloads = new R2PayloadStore(proxy.env.PAYLOADS);
      const inner = d1Sql(proxy.env.DB);
      let releaseRead: (() => void) | undefined;
      const paused = new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      let armed = false;
      const gated: Sql = {
        all: (query, params) => inner.all(query, params),
        run: (query, params) => inner.run(query, params),
        batch: (statements) => inner.batch(statements),
        async first<T>(query: string, params?: unknown[]) {
          const row = await inner.first<T>(query, params);
          if (armed && query.includes("FROM traces WHERE id")) {
            armed = false;
            await paused;
          }
          return row;
        },
      };
      const reader = new SqlTraceStore(gated, payloads);
      const writer = new SqlTraceStore(inner, payloads);
      await writer.insertApiKey({
        id: "key_pub",
        projectId: "proj_pub",
        projectName: "pub",
        name: "pub",
        prefix: "ask_pub",
        hash: await sha256Hex(`ask_${"p".repeat(40)}`),
        createdAt: 1,
      });
      await writer.ingest("proj_pub", [bigTrace("old", "INOLD", "OUTOLD")], false);
      armed = true;
      const reading = reader.get(TRACE_ID, "proj_pub");
      await new Promise((resolve) => setTimeout(resolve, 40));
      await writer.ingest("proj_pub", [bigTrace("new", "INNEW", "OUTNEW")], false);
      releaseRead?.();
      const view = await reading;
      const input = (view?.spans[0]?.input as { text: string } | undefined)?.text ?? "";
      const output = (view?.spans[0]?.output as { text: string } | undefined)?.text ?? "";
      if (view?.trace.name === "old") {
        expect(input.startsWith("INOLD")).toBe(true);
        expect(output.startsWith("OUTOLD")).toBe(true);
      } else {
        expect(view?.trace.name).toBe("new");
        expect(input.startsWith("INNEW")).toBe(true);
        expect(output.startsWith("OUTNEW")).toBe(true);
      }
    } finally {
      await proxy.dispose();
      rmSync(persist, { recursive: true, force: true });
    }
  });
});
