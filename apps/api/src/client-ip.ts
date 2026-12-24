import { BlockList, isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

const PRIVATE_RANGES = [
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
];

function unmapIpv4(address: string): string {
  return address.replace(/^::ffff:(?=\d+\.)/i, "");
}

function matches(list: BlockList, address: string): boolean {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Parses TRUSTED_PROXIES: "private", "none", or a comma-separated list of addresses and CIDRs. */
export function parseTrustedProxies(raw: string, variable = "TRUSTED_PROXIES"): BlockList {
  const list = new BlockList();
  for (const entry of raw.split(",").map((part) => part.trim())) {
    if (!entry || entry === "none") continue;
    for (const range of entry === "private" ? PRIVATE_RANGES : [entry]) {
      const [address = "", prefix] = range.split("/");
      const family = isIP(address);
      const bits = prefix === undefined ? (family === 6 ? 128 : 32) : Number(prefix);
      if (family === 0 || !Number.isInteger(bits) || bits < 0 || bits > (family === 6 ? 128 : 32)) {
        throw new Error(
          `${variable}: "${range}" is not an address, a CIDR range, "private" or "none"`,
        );
      }
      list.addSubnet(address, bits, family === 6 ? "ipv6" : "ipv4");
    }
  }
  return list;
}

/**
 * Finds the address of the real client. X-Forwarded-For is read from the right, and only as long
 * as the hops are trusted proxies: everything further left could have been made up by the client.
 */
export function resolveClientIp(
  peerAddress: string | undefined,
  forwardedFor: string | undefined,
  trustedProxies: BlockList,
): string | null {
  let current = peerAddress ? unmapIpv4(peerAddress) : null;
  const hops = (forwardedFor ?? "")
    .split(",")
    .map((hop) => unmapIpv4(hop.trim()))
    .filter(Boolean);
  while (current && hops.length > 0 && matches(trustedProxies, current)) {
    const next = hops.pop()!;
    if (isIP(next) === 0) break;
    current = next;
  }
  return current;
}

function peerAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined; // Not behind a real socket, for example in unit tests.
  }
}

export function clientIp(c: Context, trustedProxies: BlockList): string | null {
  return resolveClientIp(peerAddress(c), c.req.header("x-forwarded-for"), trustedProxies);
}

/**
 * Whether a request was handed over by one of `proxies`: directly, or through one server of our
 * own in between, which is the web server of the dashboard.
 */
export function cameThrough(
  peer: string | undefined,
  forwardedFor: string | undefined,
  proxies: BlockList,
  ownServers: BlockList,
): boolean {
  if (!peer) return false;
  const address = unmapIpv4(peer);
  if (matches(proxies, address)) return true;
  const previous = unmapIpv4(forwardedFor?.split(",").pop()?.trim() ?? "");
  return matches(ownServers, address) && matches(proxies, previous);
}

export function forwardingPeer(c: Context, proxies: BlockList, ownServers: BlockList): boolean {
  return cameThrough(peerAddress(c), c.req.header("x-forwarded-for"), proxies, ownServers);
}
