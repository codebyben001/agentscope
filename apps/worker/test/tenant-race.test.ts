import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isHttpError, payloadKey, sha256Hex } from "@agentscope/core";
import { R2PayloadStore, type PayloadStore } from "../src/payloads.js";
import { d1Sql } from "../src/sql.js";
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

const TRACE_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SPAN_ID = "aaaaaaaaaaaaaaaa";
const START = Date.UTC(2026, 11, 12);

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

function trace(name: string, secret: string) {
  const big = `${secret}:${"x".repeat(5000)}`;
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
        input: { text: big },
        output: { text: `${secret}-out` },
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

describe("tenant isolation race", () => {
  it("lets only one project claim a concurrent same-id first ingest on local D1 and R2", async () => {
    const persist = mkdtempSync(join(tmpdir(), "agentscope-d1-"));
    const proxy = await getPlatformProxy({
      configPath: "wrangler.jsonc",
      persist: { path: persist },
      remoteBindings: false,
    });
    try {
      await applyMigrations(proxy.env.DB);
      const payloads = new DelayedPayloadStore(new R2PayloadStore(proxy.env.PAYLOADS), 75);
      const left = new SqlTraceStore(d1Sql(proxy.env.DB), payloads);
      const right = new SqlTraceStore(d1Sql(proxy.env.DB), payloads);
      await left.insertApiKey({
        id: "key_left",
        projectId: "proj_left",
        projectName: "left",
        name: "left",
        prefix: "ask_left",
        hash: await sha256Hex(`ask_${"l".repeat(40)}`),
        createdAt: 1,
      });
      await right.insertApiKey({
        id: "key_right",
        projectId: "proj_right",
        projectName: "right",
        name: "right",
        prefix: "ask_right",
        hash: await sha256Hex(`ask_${"r".repeat(40)}`),
        createdAt: 1,
      });

      const settled = await Promise.allSettled([
        left.ingest("proj_left", [trace("left-run", "LEFTSECRET")], false),
        right.ingest("proj_right", [trace("right-run", "RIGHTSECRET")], false),
      ]);
      const fulfilled = settled.filter((entry) => entry.status === "fulfilled");
      const rejected = settled.filter((entry) => entry.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const failure = rejected[0];
      expect(failure?.status).toBe("rejected");
      if (failure?.status === "rejected") {
        expect(isHttpError(failure.reason)).toBe(true);
        if (isHttpError(failure.reason)) {
          expect(failure.reason.status).toBe(409);
          expect(failure.reason.message).toMatch(/another project/);
        }
      }

      const leftView = await left.get(TRACE_ID, "proj_left");
      const rightView = await right.get(TRACE_ID, "proj_right");
      const owners = [leftView, rightView].filter((view) => view !== null);
      expect(owners).toHaveLength(1);
      const winner = leftView ? "left" : "right";
      const visible = leftView ?? rightView;
      const hidden = leftView ? rightView : leftView;
      expect(hidden).toBeNull();
      const input = visible?.spans[0]?.input as { text: string };
      expect(input.text.startsWith(winner === "left" ? "LEFTSECRET" : "RIGHTSECRET")).toBe(true);
      expect(input.text.includes(winner === "left" ? "RIGHTSECRET" : "LEFTSECRET")).toBe(false);

      const leftKey = payloadKey("proj_left", TRACE_ID, SPAN_ID, "input");
      const rightKey = payloadKey("proj_right", TRACE_ID, SPAN_ID, "input");
      expect(leftKey).toContain("proj_left");
      expect(rightKey).toContain("proj_right");
      expect(leftKey).not.toBe(rightKey);
      const leftListed = await proxy.env.PAYLOADS.list({ prefix: `${leftKey}/` });
      const rightListed = await proxy.env.PAYLOADS.list({ prefix: `${rightKey}/` });
      const storedKeys = [...leftListed.objects, ...rightListed.objects].map(
        (object) => object.key,
      );
      expect(storedKeys).toHaveLength(1);
      const storedObject = storedKeys[0] ? await proxy.env.PAYLOADS.get(storedKeys[0]) : null;
      const body = storedObject ? await storedObject.text() : "";
      expect(body.includes(winner === "left" ? "LEFTSECRET" : "RIGHTSECRET")).toBe(true);
      expect(body.includes(winner === "left" ? "RIGHTSECRET" : "LEFTSECRET")).toBe(false);
    } finally {
      await proxy.dispose();
      rmSync(persist, { recursive: true, force: true });
    }
  });
});
