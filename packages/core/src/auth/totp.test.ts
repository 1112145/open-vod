import { describe, expect, it } from "vitest";
import { encodeBase32, matchTotpCode, totpCode, totpStep, totpUri } from "./totp.js";

/** The secret and codes of RFC 6238, appendix B. */
const SECRET = Buffer.from("12345678901234567890");

describe("one-time codes", () => {
  it.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ])("matches the RFC at %i seconds", (seconds, code) => {
    expect(totpCode(SECRET, totpStep(seconds * 1000), 8)).toBe(code);
  });

  it("accepts a clock that is one step off, and no more", () => {
    const at = 1_700_000_000_000;
    const step = totpStep(at);
    for (const off of [-1, 0, 1]) {
      expect(matchTotpCode(SECRET, totpCode(SECRET, step + off), at)).toBe(step + off);
    }
    for (const off of [-2, 2]) {
      expect(matchTotpCode(SECRET, totpCode(SECRET, step + off), at)).toBeNull();
    }
    expect(matchTotpCode(SECRET, "12345", at)).toBeNull();
  });

  it("writes the secret the way authenticator apps read it", () => {
    // RFC 4648 test vectors, without padding.
    expect(["f", "fo", "foo", "foob", "fooba", "foobar"].map((s) => encodeBase32(Buffer.from(s)))).toEqual(
      ["MY", "MZXQ", "MZXW6", "MZXW6YQ", "MZXW6YTB", "MZXW6YTBOI"],
    );
    expect(totpUri(SECRET, { issuer: "open-vod", account: "a+b@example.com" })).toBe(
      "otpauth://totp/open-vod:a%2Bb%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=open-vod",
    );
  });
});
