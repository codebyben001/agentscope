import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { demoTraces, payloadKey, sha256Hex } from "@agentscope/core";
import { MemoryPayloadStore } from "../src/payloads.js";
import type { Sql } from "../src/sql.js";
import { SqlTraceStore } from "../src/sql-store.js";

function sqlite(): Sql {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
  return {
    async all<T>(query: string, params: unknown[] = []): Promise<T[]> {
      return db.prepare(query).all(...(params as never[])) as T[];
    },
    async first<T>(query: string, params: unknown[] = []): Promise<T | null> {
      const row = db.prepare(query).get(...(params as never[])) as T | undefined;
      return row ?? null;
    },
    async run(query: string, params: unknown[] = []): Promise<void> {
      db.prepare(query).run(...(params as never[]));
    },
    async batch(statements): Promise<void> {
      db.exec("BEGIN");
      try {
        for (const statement of statements)
          db.prepare(statement.sql).run(...(statement.params as never[]));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

describe("sql store", () => {
  it("seeds demo traces, keeps costs, and stores large payloads outside the row", async () => {
    const payloads = new MemoryPayloadStore();
    const store = new SqlTraceStore(sqlite(), payloads);
    await store.ensureDemo();
    const listed = await store.list({ demoOnly: true, limit: 10 });
    expect(listed.traces).toHaveLength(4);
    const support = listed.traces.find((trace) => trace.id.startsWith("1111"));
    expect(support?.costMicroUsd).toBe(192);
    const detail = await store.get("11111111111111111111111111111111", true);
    expect(detail?.spans.find((span) => span.kind === "llm")?.inputTokens).toBe(800);

    const hash = await sha256Hex(`ask_${"f".repeat(40)}`);
    await store.insertApiKey({
      id: "key_sql",
      projectId: "proj_sql",
      projectName: "sql",
      name: "sql",
      prefix: "ask_ffff",
      hash,
      createdAt: 1,
    });
    const start = Date.UTC(2026, 11, 12);
    const big = "x".repeat(5000);
    await store.ingest(
      "proj_sql",
      [
        {
          traceId: "dddddddddddddddddddddddddddddddd",
          name: "big",
          serviceName: null,
          agentName: null,
          conversationId: null,
          spans: [
            {
              spanId: "dddddddddddddddd",
              parentSpanId: null,
              name: "chat",
              kind: "llm",
              operation: "chat",
              status: "ok",
              provider: "openai",
              requestModel: "gpt-4o-mini",
              responseModel: null,
              startedAt: start,
              endedAt: start + 50,
              inputTokens: 12,
              outputTokens: 3,
              cacheReadTokens: null,
              reasoningTokens: null,
              finishReasons: [],
              toolName: null,
              agentName: null,
              errorMessage: null,
              attributes: {},
              input: { text: big },
              output: { text: "ok" },
            },
          ],
        },
      ],
      false,
    );
    const key = payloadKey(
      "proj_sql",
      "dddddddddddddddddddddddddddddddd",
      "dddddddddddddddd",
      "input",
    );
    expect(await payloads.get(key)).toContain(big.slice(0, 20));
    const hidden = await store.get("dddddddddddddddddddddddddddddddd", true);
    expect(hidden).toBeNull();
    const visible = await store.get("dddddddddddddddddddddddddddddddd", false);
    expect((visible?.spans[0]?.input as { text: string }).text).toBe(big);

    await store.ingest(
      "proj_sql",
      [
        {
          traceId: "dddddddddddddddddddddddddddddddd",
          name: "big",
          serviceName: null,
          agentName: null,
          conversationId: null,
          spans: [
            {
              spanId: "dddddddddddddddd",
              parentSpanId: null,
              name: "chat",
              kind: "llm",
              operation: "chat",
              status: "ok",
              provider: "openai",
              requestModel: "gpt-4o-mini",
              responseModel: null,
              startedAt: start,
              endedAt: start + 80,
              inputTokens: 12,
              outputTokens: 3,
              cacheReadTokens: null,
              reasoningTokens: null,
              finishReasons: [],
              toolName: null,
              agentName: null,
              errorMessage: null,
              attributes: {},
              input: { text: big },
              output: { text: "ok" },
            },
          ],
        },
      ],
      false,
    );
    const again = await store.get("dddddddddddddddddddddddddddddddd", false);
    expect(again?.trace.inputTokens).toBe(12);
    await expect(store.ingest("proj_sql", demoTraces().slice(0, 1), false)).rejects.toThrow(
      /read-only/,
    );
  });

  it("refuses reserved demo ids before seeding and drops spans removed on re-ingest", async () => {
    const store = new SqlTraceStore(sqlite(), new MemoryPayloadStore());
    await expect(store.ingest("proj_sql", demoTraces().slice(0, 1), false)).rejects.toThrow(
      /read-only/,
    );
    await store.insertApiKey({
      id: "key_sql",
      projectId: "proj_sql",
      projectName: "sql",
      name: "sql",
      prefix: "ask_ffff",
      hash: "ab",
      createdAt: 1,
    });
    const start = Date.UTC(2026, 11, 12);
    const span = (id: string, tokens: number) => ({
      spanId: id,
      parentSpanId: null,
      name: "chat",
      kind: "llm" as const,
      operation: "chat",
      status: "ok" as const,
      provider: "openai",
      requestModel: "gpt-4o-mini",
      responseModel: null,
      startedAt: start,
      endedAt: start + 10,
      inputTokens: tokens,
      outputTokens: 1,
      cacheReadTokens: null,
      reasoningTokens: null,
      finishReasons: [],
      toolName: null,
      agentName: null,
      errorMessage: null,
      attributes: {},
      input: null,
      output: null,
    });
    const body = {
      traceId: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      name: "replace",
      serviceName: null,
      agentName: null,
      conversationId: null,
    };
    await store.ingest(
      "proj_sql",
      [{ ...body, spans: [span("eeeeeeeeeeeeeeee", 10), span("ffffffffffffffff", 5)] }],
      false,
    );
    await store.ingest("proj_sql", [{ ...body, spans: [span("eeeeeeeeeeeeeeee", 10)] }], false);
    const detail = await store.get("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", false);
    expect(detail?.spans).toHaveLength(1);
    expect(detail?.trace.inputTokens).toBe(10);
  });

  it("escapes like filters", async () => {
    const store = new SqlTraceStore(sqlite(), new MemoryPayloadStore());
    await store.ensureDemo();
    const wild = await store.list({ demoOnly: true, q: "%", limit: 10 });
    expect(wild.traces).toEqual([]);
    const found = await store.list({ demoOnly: true, q: "invoice", limit: 10 });
    expect(found.traces).toHaveLength(2);
  });
});
