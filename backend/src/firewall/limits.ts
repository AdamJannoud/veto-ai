/**
 * Idempotency & daily write caps (deterministic, zero AI).
 *
 * - Idempotency: a unique `actionId` can only be applied once; a duplicate
 *   approval returns the cached result and never double-writes.
 * - Daily caps: configurable daily write limit (default 20) — exceeding it
 *   returns HTTP 429 (rate limited) with no write applied.
 */

export interface DailyLimitResult {
  allowed: boolean;
  reason?: 'DAILY_LIMIT_REACHED';
  used: number;
  limit: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class DailyWriteLimiter {
  private counters = new Map<string, { count: number; dayStart: number }>();

  constructor(private readonly limit: number = 20) {}

  private dayKey(now: number): string {
    return new Date(now).toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
  }

  tryConsume(now: number = Date.now()): DailyLimitResult {
    const key = this.dayKey(now);
    const current = this.counters.get(key);
    const dayStart = now - (now % DAY_MS);
    if (!current || now - current.dayStart >= DAY_MS) {
      this.counters.set(key, { count: 1, dayStart });
      return { allowed: true, used: 1, limit: this.limit };
    }
    if (current.count >= this.limit) {
      return { allowed: false, reason: 'DAILY_LIMIT_REACHED', used: current.count, limit: this.limit };
    }
    current.count += 1;
    return { allowed: true, used: current.count, limit: this.limit };
  }

  usedToday(now: number = Date.now()): number {
    const key = this.dayKey(now);
    const current = this.counters.get(key);
    if (!current || now - current.dayStart >= DAY_MS) return 0;
    return current.count;
  }

  /** Get the daily write limit */
  getLimit(): number {
    return this.limit;
  }
}

/**
 * Idempotency helper: deduplicate writes by action id.
 * `applied` records whether the write has been executed for this id.
 */
export class IdempotencyGuard {
  private applied = new Set<string>();

  /** Returns true if this actionId has not yet been applied. */
  tryMark(actionId: string): boolean {
    if (this.applied.has(actionId)) return false;
    this.applied.add(actionId);
    return true;
  }

  has(actionId: string): boolean {
    return this.applied.has(actionId);
  }
}
