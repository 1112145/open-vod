import { describe, expect, it } from "vitest";
import { parseTrustedProxies, resolveClientIp } from "./client-ip.js";

const trusted = parseTrustedProxies("private");

describe("resolveClientIp", () => {
  it("ignores X-Forwarded-For from a peer that is not a trusted proxy", () => {
    expect(resolveClientIp("203.0.113.9", "198.51.100.1", trusted)).toBe("203.0.113.9");
  });

  it("takes the nearest address that is not a trusted proxy", () => {
    expect(resolveClientIp("172.18.0.5", "1.2.3.4, 198.51.100.7, 10.0.0.2", trusted)).toBe(
      "198.51.100.7",
    );
  });

  it("does not believe an address the client added on the left", () => {
    expect(resolveClientIp("172.18.0.5", "6.6.6.6, 198.51.100.7", trusted)).toBe("198.51.100.7");
  });

  it("unmaps IPv4 addresses of dual-stack sockets", () => {
    expect(resolveClientIp("::ffff:127.0.0.1", "198.51.100.7", trusted)).toBe("198.51.100.7");
  });

  it("stops at something that is not an address", () => {
    expect(resolveClientIp("127.0.0.1", "unknown", trusted)).toBe("127.0.0.1");
  });
});

describe("parseTrustedProxies", () => {
  it("accepts addresses, ranges and none", () => {
    expect(resolveClientIp("203.0.113.9", "1.1.1.1", parseTrustedProxies("203.0.113.0/24"))).toBe(
      "1.1.1.1",
    );
    expect(resolveClientIp("127.0.0.1", "1.1.1.1", parseTrustedProxies("none"))).toBe("127.0.0.1");
  });

  it("rejects anything else at startup", () => {
    expect(() => parseTrustedProxies("my-proxy")).toThrow(/TRUSTED_PROXIES/);
    expect(() => parseTrustedProxies("10.0.0.0/64")).toThrow(/TRUSTED_PROXIES/);
  });
});
