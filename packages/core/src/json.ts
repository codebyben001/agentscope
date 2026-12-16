import { LIMITS } from "./limits.js";
import { HttpError } from "./errors.js";

const SECRET_KEY = /(authorization|api[-_]?key|secret|password|token|credential|cookie)/i;
const SECRET_VALUE = /^(ask_[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|Bearer\s+\S+)$/;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > LIMITS.maxJsonDepth) return "[truncated]";
  if (typeof value === "string") {
    if (SECRET_VALUE.test(value)) return "[redacted]";
    if (value.length > 8_000) return `${value.slice(0, 8_000)}…`;
    return value;
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null ||
    value === undefined
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((entry) => redact(entry, depth + 1));
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(value)) {
      if (count >= LIMITS.maxAttributes) break;
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      count += 1;
      output[key] = SECRET_KEY.test(key) ? "[redacted]" : redact(entry, depth + 1);
    }
    return output;
  }
  return null;
}

export function assertBoundedJson(value: unknown): void {
  let nodes = 0;
  const walk = (current: unknown, depth: number): void => {
    nodes += 1;
    if (nodes > LIMITS.maxJsonNodes || depth > LIMITS.maxJsonDepth) {
      throw new HttpError(400, "json value exceeds size limits");
    }
    if (typeof current === "string") {
      if (current.length > 100_000) throw new HttpError(400, "json string exceeds size limits");
      return;
    }
    if (Array.isArray(current)) {
      for (const entry of current) walk(entry, depth + 1);
      return;
    }
    if (current && typeof current === "object") {
      for (const entry of Object.values(current)) walk(entry, depth + 1);
    }
  };
  walk(value, 0);
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

export async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared) || Number(declared) > maxBytes) {
      throw new HttpError(413, "payload too large");
    }
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "payload too large");
    }
    chunks.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes);
}
