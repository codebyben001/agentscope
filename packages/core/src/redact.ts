import { LIMITS } from "./limits.js";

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
  if (value && typeof value === "object") {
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
