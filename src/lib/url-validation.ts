import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// Addresses that lead into a private network or back to this server.
const inside = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) inside.addSubnet(net, bits, "ipv4");
// Of IPv6, only what is given out for the internet (2000::/3) is let through, and of that not the ways to wrap an IPv4 address.
const outside = new BlockList();
outside.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 32], ["2002::", 16]] as const) inside.addSubnet(net, bits, "ipv6");

function isPublicIp(ip: string): boolean {
  return isIP(ip) === 4 ? !inside.check(ip, "ipv4") : outside.check(ip, "ipv6") && !inside.check(ip, "ipv6");
}

/** A web address with a public name or number. What the name stands for is for `isPublicAddress`. */
export function isValidPublicUrl(urlString: string): boolean {
  if (!URL.canParse(urlString)) return false;
  const url = new URL(urlString), host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!["http:", "https:"].includes(url.protocol)) return false;
  if (isIP(host)) return isPublicIp(host);
  return host.includes(".") && !/\.(internal|local|localhost)$/.test(host);
}

/** Whether every address a name stands for is public. */
export async function isPublicAddress(hostname: string): Promise<boolean> {
  try {
    const found = await lookup(hostname.replace(/^\[|\]$/g, ""), { all: true });
    return found.length > 0 && found.every(({ address }) => isPublicIp(address));
  } catch {
    return false;
  }
}
