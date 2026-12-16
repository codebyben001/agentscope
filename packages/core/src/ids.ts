const HEX = "0123456789abcdef";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += HEX[(byte >> 4) & 0xf] + HEX[byte & 0xf];
  }
  return out;
}

export function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return bytesToHex(buffer);
}

export function newTraceId(): string {
  return randomHex(16);
}

export function newSpanId(): string {
  return randomHex(8);
}

export function isTraceId(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value);
}

export function isSpanId(value: string): boolean {
  return /^[0-9a-f]{16}$/.test(value);
}

export function normalizeHexId(value: string, kind: "trace" | "span"): string | null {
  const hex = value.trim().toLowerCase();
  if (kind === "trace" && isTraceId(hex)) return hex;
  if (kind === "span" && isSpanId(hex)) return hex;
  return null;
}

const API_KEY_PATTERN = /^ask_[A-Za-z0-9_-]{40,80}$/;

export function isApiKeyShape(value: string): boolean {
  return API_KEY_PATTERN.test(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export function timingSafeEqual(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    const a = index < left.length ? left.charCodeAt(index) : 0;
    const b = index < right.length ? right.charCodeAt(index) : 0;
    diff |= a ^ b;
  }
  return diff === 0;
}

export function payloadKey(
  projectId: string,
  traceId: string,
  spanId: string,
  part: "input" | "output",
): string {
  if (!/^proj_[a-z0-9_]+$/.test(projectId) || !isTraceId(traceId) || !isSpanId(spanId)) {
    throw new Error("invalid payload key");
  }
  return `p/${projectId}/${traceId}/${spanId}/${part}`;
}
