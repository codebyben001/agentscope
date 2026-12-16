export interface RateDecision {
  ok: boolean;
  retryAfterSec: number;
  limit: number;
  remaining: number;
}

interface Bucket {
  windowStart: number;
  count: number;
}

export class MemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly rules: Record<string, number>,
    private readonly windowMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  take(rule: string, id: string): RateDecision {
    const limit = this.rules[rule] ?? 0;
    if (limit <= 0) {
      return { ok: true, retryAfterSec: 0, limit: 0, remaining: 0 };
    }
    const now = this.now();
    const windowStart = now - (now % this.windowMs);
    const key = `${rule}:${id}`;
    const current = this.buckets.get(key);
    if (!current || current.windowStart !== windowStart) {
      this.buckets.set(key, { windowStart, count: 1 });
      this.evict(windowStart);
      return { ok: true, retryAfterSec: 0, limit, remaining: limit - 1 };
    }
    if (current.count >= limit) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((current.windowStart + this.windowMs - now) / 1000),
      );
      return { ok: false, retryAfterSec, limit, remaining: 0 };
    }
    current.count += 1;
    return { ok: true, retryAfterSec: 0, limit, remaining: limit - current.count };
  }

  private evict(activeWindow: number): void {
    if (this.buckets.size < 4_000) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.windowStart !== activeWindow) this.buckets.delete(key);
    }
  }
}
