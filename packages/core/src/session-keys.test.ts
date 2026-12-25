import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSessionKey, wrapForSession } from "./session-keys.js";

describe("wrapForSession", () => {
  it("can be undone with Web Crypto and the secret of the same session only", async () => {
    const masterKey = randomBytes(32);
    const contentKey = randomBytes(16);
    const { secret, wrapped } = createSessionKey("s-1", masterKey);
    const answer = wrapForSession(contentKey, { sessionId: "s-1", sessionKeyWrapped: wrapped, masterKey });
    expect(answer).toHaveLength(44);
    const unwrap = async (key: Buffer) =>
      Buffer.from(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: answer.subarray(0, 12) },
          await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]),
          answer.subarray(12),
        ),
      );
    expect(await unwrap(Buffer.from(secret, "base64"))).toEqual(contentKey);
    await expect(unwrap(randomBytes(32))).rejects.toThrow();
    expect(() =>
      wrapForSession(contentKey, { sessionId: "s-2", sessionKeyWrapped: wrapped, masterKey }),
    ).toThrow();
  });
});
