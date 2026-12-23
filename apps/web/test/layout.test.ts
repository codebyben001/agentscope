import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MOCK_REPLAY_LABEL,
  MockProvider,
  SYNTHETIC_TRACE_ID,
  syntheticTraceView,
} from "@agentscope/core";
import { fetchMeta, metadataIsSyntheticDemo, resolveExhibitMode, type Meta } from "../src/api";
import { barBox, exhibitFacts, formatCost, spanDepths } from "../src/layout";

const demoMeta: Meta = {
  name: "agentscope",
  demoMode: true,
  deployedCommit: "local",
  dataSource: "synthetic",
  replay: { provider: "mock", mock: true, label: MOCK_REPLAY_LABEL },
  priceTable: {
    version: "2026-12-16",
    note: "Estimates from published standard list prices. Not an invoice.",
  },
};

describe("waterfall layout", () => {
  it("places a span inside the trace window", () => {
    const box = barBox(150, 350, 100, 400);
    expect(box.left).toBe("12.5%");
    expect(box.width).toBe("50%");
  });

  it("stops parent cycles from recursing", () => {
    const depths = spanDepths([
      { id: "a", parentSpanId: "b" },
      { id: "b", parentSpanId: "a" },
    ]);
    expect(depths.get("a")).toBeLessThanOrEqual(12);
    expect(depths.get("b")).toBeLessThanOrEqual(12);
  });

  it("labels partial cost estimates", () => {
    expect(formatCost(192, true)).toBe("$0.000192");
    expect(formatCost(-75, true)).toBe("-$0.000075");
    expect(formatCost(192, false)).toBe("$0.000192 partial");
    expect(formatCost(null, false)).toBe("unpriced");
  });
});

describe("synthetic exhibit", () => {
  it("fails closed when metadata is missing or failed", () => {
    expect(resolveExhibitMode(null, false)).toBe("synthetic");
    expect(resolveExhibitMode(demoMeta, true)).toBe("synthetic");
    expect(
      resolveExhibitMode({ ...demoMeta, demoMode: undefined as unknown as boolean }, false),
    ).toBe("synthetic");
    expect(resolveExhibitMode({ ...demoMeta, demoMode: false, dataSource: "project" }, false)).toBe(
      "synthetic",
    );
  });

  it("asserts the live metadata shape for synthetic mock replay", () => {
    expect(metadataIsSyntheticDemo(demoMeta)).toBe(true);
    expect(
      metadataIsSyntheticDemo({
        ...demoMeta,
        demoMode: false,
        dataSource: "project",
        replay: { provider: "openai", mock: false, label: MOCK_REPLAY_LABEL },
      }),
    ).toBe(false);
  });

  it("shows planned call, observed call, error and unknown effect", () => {
    const view = syntheticTraceView();
    expect(view.trace.id).toBe(SYNTHETIC_TRACE_ID);
    expect(exhibitFacts(view.spans)).toEqual({
      planned: "write_if_version",
      observed: "force_write",
      error: "diverged from planned tool write_if_version",
      effect: "unknown",
    });
  });

  it("replays only synthetic model output and never reads a project key", async () => {
    const view = syntheticTraceView();
    const tool = view.spans.find((span) => span.kind === "tool");
    const llm = view.spans.find((span) => span.kind === "llm");
    const before = JSON.stringify(tool?.output ?? null);
    const replay = await new MockProvider().complete({
      model: llm?.requestModel ?? "gpt-4o-mini",
      prompt: view.suggest[llm?.id ?? ""] ?? "edited",
    });
    expect(replay.mock).toBe(true);
    expect(replay.note).toBe(MOCK_REPLAY_LABEL);
    expect(replay.text).toContain("No external model was called");
    expect(JSON.stringify(tool?.output ?? null)).toBe(before);
    expect(tool?.toolName).toBe("force_write");

    const api = readFileSync(new URL("../src/api.ts", import.meta.url), "utf8");
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(api).not.toMatch(/projectKey|authorization|Bearer /i);
    expect(app).not.toMatch(/projectKey|sessionStorage|setApiKey/);
    expect(app).toMatch(/MockProvider/);
    expect(app).not.toMatch(/fetch\("\/api\/replay"/);

    const fetches: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetches.push(`${init?.method ?? "GET"} ${String(input)}`);
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBeNull();
      return new Response(JSON.stringify(demoMeta), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const meta = await fetchMeta();
      expect(meta.demoMode).toBe(true);
      expect(fetches).toEqual(["GET /api/meta"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
