export interface DiffLine {
  type: "same" | "add" | "remove";
  text: string;
}

export interface LineDiff {
  lines: DiffLine[];
  truncated: boolean;
}

const MAX_LINES = 180;
const MAX_CELLS = 30_000;

export function diffLines(leftText: string, rightText: string): LineDiff {
  const leftAll = leftText.split("\n");
  const rightAll = rightText.split("\n");
  const truncated = leftAll.length > MAX_LINES || rightAll.length > MAX_LINES;
  const left = leftAll.slice(0, MAX_LINES);
  const right = rightAll.slice(0, MAX_LINES);
  if (left.length * right.length > MAX_CELLS) {
    return {
      truncated: true,
      lines: [
        ...left.slice(0, 80).map((text) => ({ type: "remove" as const, text })),
        ...right.slice(0, 80).map((text) => ({ type: "add" as const, text })),
      ],
    };
  }
  const dp: number[][] = Array.from({ length: left.length + 1 }, () =>
    Array<number>(right.length + 1).fill(0),
  );
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const next = dp[i + 1];
    if (!row || !next) continue;
    for (let j = right.length - 1; j >= 0; j -= 1) {
      row[j] =
        left[i] === right[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      lines.push({ type: "same", text: left[i] ?? "" });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ type: "remove", text: left[i] ?? "" });
      i += 1;
    } else {
      lines.push({ type: "add", text: right[j] ?? "" });
      j += 1;
    }
  }
  while (i < left.length) {
    lines.push({ type: "remove", text: left[i] ?? "" });
    i += 1;
  }
  while (j < right.length) {
    lines.push({ type: "add", text: right[j] ?? "" });
    j += 1;
  }
  return { lines, truncated };
}

export function payloadText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "";
  }
}

export function suggestPrompt(input: unknown): string {
  const text = extractPrompt(input).trim();
  if (text.length <= 8_000) return text;
  return text.slice(0, 8_000);
}

function extractPrompt(input: unknown): string {
  if (typeof input === "string") return input;
  if (Array.isArray(input)) {
    const messages = input.filter((entry) => entry && typeof entry === "object") as Record<
      string,
      unknown
    >[];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message) continue;
      const role = message.role;
      if (role === "user" || role === undefined) {
        const text = messageText(message);
        if (text) return text;
      }
    }
    const last = messages[messages.length - 1];
    return last ? messageText(last) : payloadText(input);
  }
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    if ("messages" in record) return extractPrompt(record.messages);
    if (typeof record.content === "string") return record.content;
    if (typeof record.query === "string") return record.query;
    if (typeof record.text === "string") return record.text;
  }
  return payloadText(input);
}

function messageText(message: Record<string, unknown>): string {
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { content?: unknown }).content === "string"
        ) {
          return (part as { content: string }).content;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (Array.isArray(message.parts)) {
    return message.parts
      .map((part) => {
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { content?: unknown }).content === "string"
        ) {
          return (part as { content: string }).content;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}
