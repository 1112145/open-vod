import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createMasterKeyCheckValue,
  MasterKeyMismatchError,
  parseMasterKey,
  sha256Hex,
  unwrapKey,
  verifyMasterKeyCheckValue,
  wrapKey,
} from "./crypto.js";

const HEX_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_HEX_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("crypto helpers", () => {
  it("parses 64-char hex and 32-byte base64 master keys", () => {
    const fromHex = parseMasterKey(HEX_KEY);
    expect(fromHex.length).toBe(32);

    const b64 = randomBytes(32).toString("base64");
    const fromB64 = parseMasterKey(b64);
    expect(fromB64.length).toBe(32);
    expect(fromB64.toString("base64")).toBe(b64);

    expect(() => parseMasterKey("too-short")).toThrow(/32-byte/);
    expect(() => parseMasterKey("z".repeat(64))).toThrow(/32-byte/);
  });

  it("wraps and unwraps content keys bound by AAD", () => {
    const masterKey = parseMasterKey(HEX_KEY);
    const contentKey = randomBytes(16);
    const wrapped = wrapKey(contentKey, "key-1", masterKey);

    expect(unwrapKey(wrapped, "key-1", masterKey)).toEqual(contentKey);
    expect(() => unwrapKey(wrapped, "key-2", masterKey)).toThrow();
    expect(() => unwrapKey(wrapped, "key-1", parseMasterKey(OTHER_HEX_KEY))).toThrow();
  });

  it("verifies matching master key check values and rejects mismatched keys", () => {
    const rightKey = parseMasterKey(HEX_KEY);
    const wrongKey = parseMasterKey(OTHER_HEX_KEY);
    const checkValue = createMasterKeyCheckValue(rightKey);

    expect(() => verifyMasterKeyCheckValue(checkValue, rightKey)).not.toThrow();
    expect(() => verifyMasterKeyCheckValue(checkValue, wrongKey)).toThrow(
      MasterKeyMismatchError,
    );
    expect(() => verifyMasterKeyCheckValue(checkValue, wrongKey)).toThrow(
      /content keys cannot be unwrapped/i,
    );
  });

  it("computes deterministic sha256 hex digests", () => {
    expect(sha256Hex("open-vod")).toHaveLength(64);
    expect(sha256Hex("open-vod")).toBe(sha256Hex("open-vod"));
  });
});
