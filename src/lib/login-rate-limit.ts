const FAILURES_PER_LOCKOUT = 5;
const FIRST_LOCKOUT_MS = 60 * 1000; // 1 minute
const MAX_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000; // 1 day
const CLEAR_EVERY_MS = 60 * 60 * 1000; // 1 hour
const MAX_ADDRESSES = 10_000;

interface Failures {
  count: number;
  last: number;
  lockedUntil: number;
}

/** Locks an address after every 5 failed logins, for twice as long each time. */
export class LoginRateLimit {
  private failures = new Map<string, Failures>();
  private lastCleared = 0;

  get size() {
    return this.failures.size;
  }

  /** Seconds until this address can try again, or 0 if it can now. */
  retryAfter(ip: string, now = Date.now()): number {
    const lockedUntil = this.failures.get(ip)?.lockedUntil ?? 0;
    return Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  }

  recordFailure(ip: string, now = Date.now()) {
    // Hourly rather than every call, so a flood can't make this slow
    if (now - this.lastCleared >= CLEAR_EVERY_MS) {
      this.lastCleared = now;
      for (const [key, { last }] of this.failures) {
        if (now - last > FORGET_AFTER_MS) this.failures.delete(key);
      }
    }

    const record = this.failures.get(ip) ?? { count: 0, last: now, lockedUntil: 0 };
    record.count++;
    record.last = now;
    // The count carries on after a lockout ends, so the next one is longer
    if (record.count % FAILURES_PER_LOCKOUT === 0) {
      const lockouts = record.count / FAILURES_PER_LOCKOUT;
      record.lockedUntil =
        now + Math.min(FIRST_LOCKOUT_MS * 2 ** (lockouts - 1), MAX_LOCKOUT_MS);
    }
    this.failures.delete(ip); // Added again below, so the first is always the oldest
    if (this.failures.size >= MAX_ADDRESSES) {
      this.failures.delete(this.failures.keys().next().value!);
    }
    this.failures.set(ip, record);
  }

  clear(ip: string) {
    this.failures.delete(ip);
  }
}
