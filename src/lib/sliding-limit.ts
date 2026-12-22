/** Allows each key a number of uses within any window of time. In memory only. */
export class SlidingLimit {
  private uses = new Map<string, number[]>();

  constructor(
    private max: number,
    private windowMs: number
  ) {}

  allow(key: string, now = Date.now()): boolean {
    for (const [k, times] of this.uses) {
      const recent = times.filter((t) => now - t < this.windowMs);
      if (recent.length) this.uses.set(k, recent);
      else this.uses.delete(k);
    }

    const times = this.uses.get(key) ?? [];
    if (times.length >= this.max) return false;
    this.uses.set(key, [...times, now]);
    return true;
  }
}
