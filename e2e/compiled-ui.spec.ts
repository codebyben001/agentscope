import { expect, test, type Page } from "@playwright/test";

const KEY = `ask_${"k".repeat(40)}`;

const projectMeta = {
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

async function collectProjectRequests(page: Page): Promise<string[]> {
  const hits: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname === "/api/traces" ||
      url.pathname.startsWith("/api/traces/") ||
      url.pathname === "/api/diff" ||
      url.pathname === "/api/replay"
    ) {
      hits.push(`${request.method()} ${url.pathname}`);
    }
  });
  return hits;
}

test.describe("public build", () => {
  test("public build stays synthetic and never sends a stored project key", async ({ page }) => {
    const hits = await collectProjectRequests(page);
    await page.addInitScript((key) => {
      sessionStorage.setItem("agentscope.projectKey", key);
    }, KEY);
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.goto("/");
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    await expect(page.getByLabel("project key")).toHaveCount(0);
    expect(hits).toEqual([]);
  });
});

test.describe("private build", () => {
  test("malformed metadata never activates a stored bearer", async ({ page }) => {
    const hits = await collectProjectRequests(page);
    await page.addInitScript((key) => {
      sessionStorage.setItem("agentscope.projectKey", key);
    }, KEY);
    for (const body of [{ demoMode: false }, {}, { demoMode: false, dataSource: "project" }]) {
      hits.length = 0;
      await page.route("**/api/meta", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(body),
        });
      });
      await page.goto("/");
      await expect(page.getByText("synthetic trace.")).toBeVisible();
      await expect(page.getByText("Synthetic: delayed retry overwrote newer state")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("Application error");
      await expect(page.getByLabel("project key")).toHaveCount(0);
      expect(hits).toEqual([]);
      await page.unroute("**/api/meta");
    }
  });

  test("valid project metadata can open the private key field", async ({ page }) => {
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.route("**/api/traces**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }),
      });
    });
    await page.goto("/");
    await expect(page.getByLabel("project key")).toBeVisible();
    await expect(page.getByLabel("project key")).toHaveAttribute("type", "password");
  });

  test("strict metadata rejects identity and replay label mismatches", async ({ page }) => {
    const hits = await collectProjectRequests(page);
    await page.addInitScript((key) => {
      sessionStorage.setItem("agentscope.projectKey", key);
    }, KEY);
    const invalid = [
      { ...projectMeta, name: "other-app" },
      { ...projectMeta, deployedCommit: "   " },
      { ...projectMeta, replay: { ...projectMeta.replay, label: "   " } },
      {
        ...projectMeta,
        replay: {
          provider: "openai",
          mock: false,
          label: "Mock replay. Model step only; tools are not rerun.",
        },
      },
    ];
    for (const body of invalid) {
      hits.length = 0;
      await page.route("**/api/meta", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(body),
        });
      });
      await page.goto("/");
      await expect(page.getByText("synthetic trace.")).toBeVisible();
      await expect(page.getByLabel("project key")).toHaveCount(0);
      expect(hits).toEqual([]);
      await page.unroute("**/api/meta");
    }
  });

  test("Clear stays signed out after reload when removeItem throws", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.removeItem = function removeItem() {
        throw new Error("removeItem blocked");
      };
    });
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.route("**/api/traces**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }),
      });
    });
    await page.goto("/");
    await page.getByLabel("project key").fill(KEY);
    await page.getByRole("button", { name: "Use key" }).click();
    await expect(page.getByText("project key.")).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    const hits: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      const auth = request.headers()["authorization"];
      if (
        auth &&
        (url.pathname === "/api/traces" ||
          url.pathname.startsWith("/api/traces/") ||
          url.pathname === "/api/diff" ||
          url.pathname === "/api/replay")
      ) {
        hits.push(`${request.method()} ${url.pathname}`);
      }
    });
    await page.reload();
    await expect(page.getByLabel("project key")).toBeVisible();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    expect(hits).toEqual([]);
    await expect(page.getByText("project key.")).toHaveCount(0);
  });

  test("failed key switch does not activate or restore a prior bearer", async ({ page }) => {
    const KEY_B = `ask_${"b".repeat(40)}`;
    await page.addInitScript((key) => {
      sessionStorage.setItem("agentscope.projectKey", key);
    }, KEY);
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.route("**/api/traces**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }),
      });
    });
    await page.goto("/");
    await page.getByLabel("project key").fill(KEY);
    await page.getByRole("button", { name: "Use key" }).click();
    await expect(page.getByText("project key.")).toBeVisible();
    await page.getByLabel("project key").fill(KEY_B);
    await page.getByRole("button", { name: "Use key" }).click();
    await expect(page.getByText("project key.")).toBeVisible();
    const hits: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.headers()["authorization"] && url.pathname.startsWith("/api/traces")) {
        hits.push(request.headers()["authorization"] ?? "");
      }
    });
    await page.reload();
    await expect(page.getByLabel("project key")).toBeVisible();
    expect(hits).toEqual([]);
    await expect(page.getByText("project key.")).toHaveCount(0);
  });

  test("failed Clear does not restore the prior bearer after reload", async ({ page }) => {
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.route("**/api/traces**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }),
      });
    });
    await page.goto("/");
    await page.getByLabel("project key").fill(KEY);
    await page.getByRole("button", { name: "Use key" }).click();
    await expect(page.getByText("project key.")).toBeVisible();
    await page.evaluate(() => {
      Storage.prototype.removeItem = function removeItem() {
        throw new Error("removeItem blocked");
      };
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(name: string, value: string) {
        if (name === "agentscope.projectKey") throw new Error("setItem blocked");
        return original.call(this, name, value);
      };
    });
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    const hits: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.headers()["authorization"] && url.pathname.startsWith("/api/traces")) {
        hits.push(request.headers()["authorization"] ?? "");
      }
    });
    await page.addInitScript(() => {
      Storage.prototype.removeItem = function removeItem() {
        throw new Error("removeItem blocked");
      };
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(name: string, value: string) {
        if (name === "agentscope.projectKey" && value === "") throw new Error("setItem blocked");
        return original.call(this, name, value);
      };
    });
    await page.reload();
    await expect(page.getByLabel("project key")).toBeVisible();
    expect(hits).toEqual([]);
    await expect(page.getByText("project key.")).toHaveCount(0);
  });

  test("reload never restores a bearer from storage", async ({ page }) => {
    await page.addInitScript((key) => {
      sessionStorage.setItem("agentscope.projectKey", key);
    }, KEY);
    await page.route("**/api/meta", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(projectMeta),
      });
    });
    await page.route("**/api/traces**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ traces: [], nextCursor: null, dataSource: "project" }),
      });
    });
    const hits: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.headers()["authorization"] && url.pathname.startsWith("/api/")) {
        hits.push(`${request.method()} ${url.pathname}`);
      }
    });
    await page.goto("/");
    await expect(page.getByLabel("project key")).toBeVisible();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    expect(hits).toEqual([]);

    await page.getByLabel("project key").fill(KEY);
    await page.getByRole("button", { name: "Use key" }).click();
    await expect(page.getByText("project key.")).toBeVisible();
    await page.evaluate(() => {
      Storage.prototype.setItem = function setItem() {
        throw new Error("setItem blocked");
      };
      Storage.prototype.removeItem = function removeItem() {
        throw new Error("removeItem blocked");
      };
    });
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    hits.length = 0;
    await page.reload();
    await expect(page.getByLabel("project key")).toBeVisible();
    await expect(page.getByText("synthetic trace.")).toBeVisible();
    expect(hits).toEqual([]);
    await expect(page.getByText("project key.")).toHaveCount(0);
  });
});
