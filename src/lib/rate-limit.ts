import type { NextRequest } from "next/server";

const seen = new Map<string, number[]>();

export function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/** Whether this is more than `most` times in so many seconds. */
export function isTooOften(name: string, most: number, seconds: number, now = Date.now()): boolean {
  const times = (seen.get(name) ?? []).filter((t) => t > now - seconds * 1000);
  if (times.length >= most) return true;
  times.push(now);
  seen.set(name, times);
  if (seen.size > 10000) for (const [k, v] of seen) if (v[v.length - 1] < now - 3600_000) seen.delete(k);
  return false;
}
