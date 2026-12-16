import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const local = process.argv.includes("--local");
const name = readFlag("--name") ?? "default";
const project = readFlag("--project") ?? "default";
if (!/^[\w .@-]{1,64}$/.test(name) || !/^[\w .@-]{1,64}$/.test(project)) {
  console.error("name and project may contain letters, numbers, spaces, ., _, @, and -.");
  process.exit(1);
}

const secret = `ask_${randomBytes(32).toString("base64url")}`;
const hash = createHash("sha256").update(secret).digest("hex");
const prefix = secret.slice(0, 12);
const keyId = `key_${randomBytes(8).toString("hex")}`;
const projectId = `proj_${randomBytes(8).toString("hex")}`;
const createdAt = Date.now();
const sql = [
  `INSERT OR IGNORE INTO projects (id, name, created_at) VALUES ('${projectId}', '${escapeSql(project)}', ${createdAt});`,
  `INSERT INTO api_keys (id, project_id, name, key_prefix, key_hash, created_at, revoked_at) VALUES ('${keyId}', '${projectId}', '${escapeSql(name)}', '${prefix}', '${hash}', ${createdAt}, NULL);`,
].join(" ");

const args = [
  "exec",
  "wrangler",
  "d1",
  "execute",
  "agentscope",
  local ? "--local" : "--remote",
  "--command",
  sql,
];
if (!local) args.push("--config", "wrangler.deploy.jsonc");
const result = spawnSync("pnpm", args, { cwd: root, stdio: "inherit", env: process.env });
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
console.log("");
console.log("API key (shown once):");
console.log(secret);
console.log(`project ${projectId}`);

function readFlag(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function escapeSql(value) {
  return value.replaceAll("'", "''");
}
