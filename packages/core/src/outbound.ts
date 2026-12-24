import { type LookupAddress, lookup } from "node:dns";
import { type IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/** Addresses that are not on the public internet, and forms that can hide one. */
// One list per family: Node also compares IPv4 addresses with rules for ::ffff:0:0/96.
const NOT_PUBLIC = { ipv4: new BlockList(), ipv6: new BlockList() };
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  NOT_PUBLIC.ipv4.addSubnet(address, bits, "ipv4");
}
for (const [address, bits] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 32],
  ["2001::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 9],
  ["ff00::", 8],
] as const) {
  NOT_PUBLIC.ipv6.addSubnet(address, bits, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  const family = version === 6 ? "ipv6" : "ipv4";
  return !NOT_PUBLIC[family].check(address, family);
}

export type OutboundErrorCode = "invalid_url" | "private_address" | "too_many_redirects";

/** The address cannot be used. The message is written for the person who entered it. */
export class OutboundError extends Error {
  constructor(
    readonly code: OutboundErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OutboundError";
  }
}

export interface OutboundOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal | undefined;
  /** Host names that may have a private address, from ALLOWED_PRIVATE_HOSTS. */
  allowedPrivateHosts: readonly string[];
  /** 0 by default: the answer is then the redirect itself. */
  maxRedirects?: number;
}

/** Reads an http(s) address without a user name or password. */
export function parseOutboundUrl(raw: string | URL): URL {
  const text = String(raw);
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new OutboundError(
      "invalid_url",
      "Use an address that starts with https:// or http://, without a user name or password",
    );
  }
  return url;
}

function send(url: URL, options: OutboundOptions): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const mayBePrivate = options.allowedPrivateHosts.includes(host);
  const refuse = (): OutboundError =>
    new OutboundError(
      "private_address",
      `${host} is an address in a private network. The operator has to allow it in ALLOWED_PRIVATE_HOSTS`,
    );
  // Checked on the address that is connected to, so a name cannot change its mind in between.
  const checkedLookup: LookupFunction = (hostname, lookupOptions, done) => {
    lookup(hostname, { ...lookupOptions, all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return done(error, "", 0);
      if (!mayBePrivate && !addresses.every(({ address }) => isPublicAddress(address))) {
        return done(refuse(), "", 0);
      }
      if (lookupOptions.all) return done(null, addresses);
      return done(null, addresses[0]!.address, addresses[0]!.family);
    });
  };

  return new Promise((resolve, reject) => {
    // Addresses without a name are never looked up.
    if (isIP(host) && !mayBePrivate && !isPublicAddress(host)) return reject(refuse());
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        method: options.method ?? "GET",
        headers: {
          "User-Agent": "open-vod",
          ...options.headers,
          ...(options.body === undefined
            ? {}
            : { "Content-Length": String(Buffer.byteLength(options.body)) }),
        },
        agent: false,
        lookup: checkedLookup,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      resolve,
    );
    request.on("error", reject);
    request.end(options.body);
  });
}

/**
 * Requests an address that a user entered. Refuses everything in private networks, where services
 * often trust whoever can reach them. The caller has to read or destroy the answer.
 */
export async function requestOutbound(
  address: string | URL,
  options: OutboundOptions,
): Promise<IncomingMessage> {
  let url = parseOutboundUrl(address);
  for (let left = options.maxRedirects ?? 0; ; left -= 1) {
    const response = await send(url, options);
    const { location } = response.headers;
    const isRedirect = [301, 302, 303, 307, 308].includes(response.statusCode!) && location;
    if (!isRedirect || !options.maxRedirects) return response;
    response.destroy();
    if (left === 0) {
      throw new OutboundError("too_many_redirects", "This address redirects too many times");
    }
    url = parseOutboundUrl(URL.canParse(location, url.href) ? new URL(location, url) : location);
  }
}
