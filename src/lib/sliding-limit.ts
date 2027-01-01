const MAX_KEYS = 10_000;

/** Allows each key a number of uses within any window of time. In memory only. */
export class SlidingLimit {
  private uses = new Map<string, number[]>();
  private lastCleared = 0;

  constructor(
    private max: number,
    private windowMs: number
  ) {}

  get size() {
    return this.uses.size;
  }

  /** Whether `allow` would say yes, without a use. */
  hasRoom(key: string, now = Date.now()): boolean {
    return (this.uses.get(key) ?? []).filter((t) => now - t < this.windowMs).length < this.max;
  }

  allow(key: string, now = Date.now()): boolean {
    // Once per window rather than every call, so a flood can't make this slow
    if (now - this.lastCleared >= this.windowMs) {
      this.lastCleared = now;
      for (const [k, times] of this.uses) {
        if (now - times[times.length - 1] >= this.windowMs) this.uses.delete(k);
      }
    }

    const times = (this.uses.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (times.length >= this.max) return false;
    this.uses.delete(key); // Added again below, so the first key is always the oldest
    if (this.uses.size >= MAX_KEYS) this.uses.delete(this.uses.keys().next().value!);
    this.uses.set(key, [...times, now]);
    return true;
  }
}
