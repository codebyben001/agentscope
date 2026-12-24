/**
 * @vitest-environment jsdom
 */
import { MOCK_REPLAY_LABEL } from "@agentscope/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Meta } from "../src/api";
import { PrivateApp } from "../src/PrivateApp";
import { fetchTraces, setApiKey } from "../src/private-api";

const KEY_A = `ask_${"a".repeat(40)}`;
const KEY_B = `ask_${"b".repeat(40)}`;
const TRACE_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TRACE_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const TRACE_A2 = "cccccccccccccccccccccccccccccccc";

const paidMeta: Meta = {
  name: "agentscope",
  demoMode: false,
  deployedCommit: "local",
  dataSource: "project",
  replay: {
    provider: "openai",
    mock: false,
    label: "Paid OpenAI replay. Model step only; tools are not rerun.",
  },
  priceTable: {
    version: "2026-12-16",
    note: "Estimates from published standard list prices. Not an invoice.",
  },
};

function summary(id: string, name: string) {
  return {
    id,
    name,
    status: "ok" as const,
    serviceName: "svc",
    agentName: "agent",
    conversationId: null,
    startedAt: Date.UTC(2026, 11, 12),
    endedAt: Date.UTC(2026, 11, 12) + 10,
    durationMs: 10,
    spanCount: 1,
    inputTokens: 1,
    outputTokens: 1,
    costMicroUsd: 1,
    costComplete: true,
    errorMessage: null,
    demo: false,
    priceVersion: "2026-12-16",
  };
}

function detail(id: string, name: string) {
  return {
    trace: summary(id, name),
    spans: [
      {
        id: "aaaaaaaaaaaaaaaa",
        parentSpanId: null,
        name: "chat",
        kind: "llm" as const,
        operation: "chat",
        status: "ok" as const,
        provider: "openai",
        requestModel: "gpt-4o-mini",
        responseModel: "gpt-4o-mini",
        startedAt: Date.UTC(2026, 11, 12),
        endedAt: Date.UTC(2026, 11, 12) + 10,
        durationMs: 10,
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: null,
        reasoningTokens: null,
        costMicroUsd: 1,
        priceVersion: "2026-12-16",
        finishReasons: ["stop"],
        toolName: null,
        agentName: "agent",
        errorMessage: null,
        attributes: {},
        input: { text: name },
        output: { text: name },
      },
    ],
    breakdown: { byModel: [], byKind: [] },
    suggest: { aaaaaaaaaaaaaaaa: "edited" },
    dataSource: "project",
  };
}

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function setInput(value: string) {
  const input = document.querySelector('input[aria-label="project key"]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submitKey(value: string) {
  await act(async () => {
    setInput(value);
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("private UI isolation and pagination", () => {
  let root: Root | null = null;
  const original = globalThis.fetch;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    document.body.innerHTML = "";
    sessionStorage.clear();
    setApiKey("");
    globalThis.fetch = original;
    window.history.replaceState({}, "", "/");
  });

  async function renderApp(meta: Meta = paidMeta) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(createElement(PrivateApp, { meta }));
    });
  }

  it("ignores late list, detail, diff, error, and replay results after a key switch or logout", async () => {
    const pending: Array<() => void> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      const project = auth.includes(KEY_A) ? "A" : auth.includes(KEY_B) ? "B" : "none";
      const delay = project === "A" ? 220 : 0;
      const failList = path === "/api/traces" || path.startsWith("/api/traces?");
      const respond = () => {
        if (path === "/api/replay") {
          return new Response(
            JSON.stringify({
              provider: "openai",
              model: "gpt-4o-mini",
              text: project === "A" ? "ALPHA_REPLAY_SECRET" : "BETA_REPLAY_OK",
              inputTokens: 1,
              outputTokens: 1,
              mock: false,
              note: "paid",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (path.startsWith("/api/traces/") && !path.includes("?")) {
          const id = path.slice("/api/traces/".length);
          const name = project === "A" ? "alpha-detail" : "beta-detail";
          return new Response(JSON.stringify(detail(id, name)), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (path.startsWith("/api/diff")) {
          return new Response(
            JSON.stringify({
              left: summary(project === "A" ? TRACE_A : TRACE_B, `${project}-left`),
              right: summary(project === "A" ? TRACE_A2 : TRACE_B, `${project}-right`),
              summary: {
                durationDeltaMs: 0,
                inputTokenDelta: 0,
                outputTokenDelta: 0,
                costDeltaMicroUsd: 0,
                statusChanged: false,
              },
              spans: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (failList && project === "A" && path.includes("fail=1")) {
          return new Response(JSON.stringify({ error: "alpha-list-boom" }), {
            status: 500,
            headers: { "content-type": "application/json" },
          });
        }
        const traces =
          project === "A"
            ? [summary(TRACE_A, "alpha-run"), summary(TRACE_A2, "alpha-two")]
            : [summary(TRACE_B, "beta-run")];
        return new Response(JSON.stringify({ traces, nextCursor: null, dataSource: "project" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };
      if (delay === 0) return respond();
      return await new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(respond()), delay);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        });
        pending.push(() => {
          clearTimeout(timer);
          resolve(respond());
        });
      });
    }) as typeof fetch;

    await renderApp();
    await submitKey(KEY_A);
    await flush(180);
    await submitKey(KEY_B);
    await flush(200);
    expect(document.body.textContent).toContain("beta-run");
    pending.splice(0).forEach((release) => release());
    await flush(280);
    expect(document.body.textContent).toContain("beta-run");
    expect(document.body.textContent).not.toContain("alpha-run");
    expect(document.body.textContent).not.toContain("alpha-list-boom");

    await act(async () => {
      window.history.pushState({}, "", `/traces/${TRACE_A}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await submitKey(KEY_A);
    await flush(180);
    await submitKey(KEY_B);
    await flush(80);
    pending.splice(0).forEach((release) => release());
    await flush(280);
    expect(document.body.textContent).toContain("beta-detail");
    expect(document.body.textContent).not.toContain("alpha-detail");

    const prompt = document.querySelector(
      'textarea[aria-label="edited prompt"]',
    ) as HTMLTextAreaElement;
    expect(prompt).toBeTruthy();
    await act(async () => {
      prompt.value = "secret-prompt-from-a";
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submitKey(KEY_A);
    await flush(180);
    await act(async () => {
      [...document.querySelectorAll("button")]
        .find((button) => /run replay/i.test(button.textContent ?? ""))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await submitKey(KEY_B);
    await flush(80);
    pending.splice(0).forEach((release) => release());
    await flush(280);
    expect(document.body.textContent).not.toContain("ALPHA_REPLAY_SECRET");
    expect(document.body.textContent).not.toContain("secret-prompt-from-a");

    await act(async () => {
      window.history.pushState({}, "", `/diff?left=${TRACE_A}&right=${TRACE_A2}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await submitKey(KEY_A);
    await flush(180);
    await submitKey(KEY_B);
    await flush(80);
    pending.splice(0).forEach((release) => release());
    await flush(280);
    expect(document.body.textContent).toContain("B-left");
    expect(document.body.textContent).not.toContain("A-left");

    await submitKey(KEY_A);
    await flush(40);
    await act(async () => {
      document
        .querySelector("button.ghost")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    pending.splice(0).forEach((release) => release());
    await flush(280);
    expect(document.body.textContent).not.toContain("alpha-run");
    expect(document.body.textContent).not.toContain("alpha-detail");
    expect(document.body.textContent).not.toContain("A-left");
    expect(document.body.textContent).not.toContain("ALPHA_REPLAY_SECRET");
    expect(document.body.textContent).toMatch(/synthetic trace/i);
  });

  it("pages past the first 50 traces and can clear back to the first page", async () => {
    const first = Array.from({ length: 50 }, (_, index) =>
      summary(index.toString(16).padStart(32, "0"), `page-one-${index}`),
    );
    const second = [summary("ffffffffffffffffffffffffffffffff", "page-two-0")];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://local.test");
      const cursor = url.searchParams.get("cursor");
      const traces = cursor ? second : first;
      return new Response(
        JSON.stringify({
          traces,
          nextCursor: cursor ? null : "CURSORPAGE2",
          dataSource: "project",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    await renderApp();
    await submitKey(KEY_A);
    await flush(220);
    expect(document.body.textContent).toContain("page-one-0");
    expect(document.body.textContent).not.toContain("page-two-0");
    const next = [...document.querySelectorAll("button")].find((button) =>
      /next page/i.test(button.textContent ?? ""),
    );
    expect(next).toBeTruthy();
    await act(async () => {
      next?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(220);
    expect(document.body.textContent).toContain("page-two-0");
    expect(document.body.textContent).not.toContain("page-one-0");
    const clear = [...document.querySelectorAll("button")].find((button) =>
      /first page|clear page/i.test(button.textContent ?? ""),
    );
    expect(clear).toBeTruthy();
    await act(async () => {
      clear?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(220);
    expect(document.body.textContent).toContain("page-one-0");
  });

  it("does not label a configured provider as mock and shows a paid-provider notice", async () => {
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ traces: [summary(TRACE_A, "alpha-run")], nextCursor: null }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }) as typeof fetch;
    await renderApp();
    await submitKey(KEY_A);
    await flush(220);
    expect(document.body.textContent).not.toContain(MOCK_REPLAY_LABEL);
    expect(document.body.textContent?.toLowerCase()).toMatch(/paid/);
    expect(document.body.textContent).toContain(paidMeta.replay.label);
  });

  it("masks the project key and survives sessionStorage failures", async () => {
    const proto = Object.getPrototypeOf(sessionStorage) as Storage;
    const originalGet = proto.getItem;
    const originalSet = proto.setItem;
    proto.getItem = () => {
      throw new Error("storage blocked");
    };
    proto.setItem = () => {
      throw new Error("storage blocked");
    };
    try {
      await renderApp();
      const input = document.querySelector('input[aria-label="project key"]') as HTMLInputElement;
      expect(input.type).toBe("password");
      await submitKey(KEY_A);
      await flush(50);
      expect(document.body.textContent).not.toContain(KEY_A);
      expect(document.body.textContent).not.toMatch(/storage blocked/);
    } finally {
      proto.getItem = originalGet;
      proto.setItem = originalSet;
    }
  });

  it("does not show a stale replay error after switching spans", async () => {
    const first = detail(TRACE_A, "alpha-detail");
    first.spans.push({
      ...first.spans[0]!,
      id: "bbbbbbbbbbbbbbbb",
      name: "chat-two",
    });
    first.suggest = {
      aaaaaaaaaaaaaaaa: "edited",
      bbbbbbbbbbbbbbbb: "edited-two",
    } as typeof first.suggest;
    first.trace.spanCount = 2;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/replay") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const timer = setTimeout(() => {
              controller.enqueue(encoder.encode(JSON.stringify({ error: "STALE_REPLAY_500" })));
              controller.close();
            }, 250);
            init?.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              controller.error(new DOMException("Aborted", "AbortError"));
            });
          },
        });
        return new Response(stream, {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      if (path.startsWith("/api/traces/")) {
        return new Response(JSON.stringify(first), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ traces: [summary(TRACE_A, "alpha-run")], nextCursor: null }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    await renderApp();
    await submitKey(KEY_A);
    await flush(220);
    await act(async () => {
      window.history.pushState({}, "", `/traces/${TRACE_A}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await flush(50);
    expect(document.body.textContent).toContain("chat-two");
    await act(async () => {
      [...document.querySelectorAll("button")]
        .find((button) => /run replay/i.test(button.textContent ?? ""))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(30);
    await act(async () => {
      [...document.querySelectorAll("button.span-row")]
        .find((button) => (button.textContent ?? "").includes("chat-two"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(400);
    expect(document.body.textContent).toContain("chat-two");
    expect(document.body.textContent).not.toContain("STALE_REPLAY_500");
    expect(document.body.textContent).not.toContain("request failed (500)");
  });

  it("sends the list cursor on later pages", async () => {
    const seen: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    setApiKey(KEY_A);
    await fetchTraces({ cursor: "CURSORPAGE2" });
    expect(seen[0]).toContain("cursor=CURSORPAGE2");
  });
});
