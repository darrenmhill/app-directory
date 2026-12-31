import { isIPv4, isIPv6 } from "node:net";

/**
 * The key to count requests under. One IPv6 customer usually has at least a /64
 * network, with more addresses than anyone could block, so it counts as one.
 */
export function addressKey(ip: string): string {
  if (isIPv4(ip)) return ip;
  if (!isIPv6(ip)) return "unknown";

  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];

  const [head, tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(":") : [];
    while (groups.length + after.length < 8) groups.push("0");
    groups.push(...after);
  }
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export function getClientKey(request: Request): string {
  // Railway sets X-Real-IP to the caller's address. X-Forwarded-For isn't used,
  // because a caller can put any address at the start of it.
  return addressKey(request.headers.get("x-real-ip") ?? "");
}
