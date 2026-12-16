import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const local = process.argv.includes("--local");
const configOut = process.argv.includes("--config-out")
  ? process.argv[process.argv.indexOf("--config-out") + 1]
  : "wrangler.deploy.jsonc";

if (local) {
  const applied = spawnSync(
    "pnpm",
    ["exec", "wrangler", "d1", "migrations", "apply", "agentscope", "--local"],
    { cwd: root, stdio: "inherit" },
  );
  process.exit(applied.status ?? 1);
}

const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
if (!token || !account) {
  console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required for remote setup.");
  process.exit(1);
}
if (!/^[a-f0-9]{32}$/i.test(account)) {
  console.error("CLOUDFLARE_ACCOUNT_ID is not a 32 character account id.");
  process.exit(1);
}

const databaseId = await ensureD1(account, token);
const source = readFileSync(resolve(root, "wrangler.jsonc"), "utf8");
writeFileSync(resolve(root, configOut), withDatabaseId(source, databaseId));
await ensureR2(account, token);
const migrated = spawnSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "d1",
    "migrations",
    "apply",
    "agentscope",
    "--remote",
    "--config",
    configOut,
  ],
  { cwd: root, stdio: "inherit", env: process.env },
);
if ((migrated.status ?? 1) !== 0) process.exit(migrated.status ?? 1);
console.log(`D1 agentscope is ready (${databaseId}). Wrote ${configOut}. The id is not committed.`);

async function ensureD1(accountId, apiToken) {
  const listed = await cf(accountId, apiToken, `/accounts/${accountId}/d1/database?per_page=100`);
  const rows = Array.isArray(listed.result) ? listed.result : [];
  const existing = rows.find((row) => row && row.name === "agentscope");
  const uuid = existing?.uuid ?? existing?.id;
  if (typeof uuid === "string" && isUuid(uuid)) return uuid;
  const created = await cf(accountId, apiToken, `/accounts/${accountId}/d1/database`, {
    method: "POST",
    body: JSON.stringify({ name: "agentscope" }),
  });
  const id = created.result?.uuid ?? created.result?.id;
  if (typeof id !== "string" || !isUuid(id))
    throw new Error("D1 create did not return a database id");
  return id;
}

async function ensureR2(accountId, apiToken) {
  const existing = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/agentscope-payloads`,
    { headers: { authorization: `Bearer ${apiToken}` } },
  );
  if (existing.ok) return;
  if (existing.status !== 404) {
    throw new Error(`R2 lookup failed (${existing.status})`);
  }
  await cf(accountId, apiToken, `/accounts/${accountId}/r2/buckets`, {
    method: "POST",
    body: JSON.stringify({ name: "agentscope-payloads" }),
  });
}

async function cf(accountId, apiToken, path, init = {}) {
  void accountId;
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${apiToken}`,
      "content-type": "application/json",
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const message = Array.isArray(body.errors)
      ? body.errors.map((error) => error.message).join("; ")
      : response.status;
    throw new Error(`Cloudflare API ${path} failed: ${message}`);
  }
  return body;
}

function withDatabaseId(source, id) {
  if (source.includes('"database_id"')) {
    return source.replace(/"database_id"\s*:\s*"[^"]*"/, `"database_id": "${id}"`);
  }
  return source.replace(
    '"database_name": "agentscope",',
    `"database_name": "agentscope",\n      "database_id": "${id}",`,
  );
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
