import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EmbedTokenError, signEmbedToken, verifyEmbedToken } from "./embed-token.js";

const secret = "s3cret";
const inOneHour = Math.floor(Date.now() / 1000) + 3600;
const claims = { vid: "v1", sub: "u-42", wm: "u42@example.com", exp: inOneHour };
const resolve = (kid: string) => (kid === "k1" ? secret : undefined);

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof EmbedTokenError ? error.code : String(error);
  }
  return undefined;
}

describe("embed tokens", () => {
  it("round-trips claims", () => {
    const token = signEmbedToken({ claims, kid: "k1", secret });
    expect(verifyEmbedToken(token, resolve)).toEqual(claims);
  });

  it("accepts tokens made by another JWT library", () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${encode({ typ: "JWT", kid: "k1", alg: "HS256" })}.${encode({ iat: 1, ...claims })}`;
    const signature = createHmac("sha256", secret).update(input).digest("base64url");
    expect(verifyEmbedToken(`${input}.${signature}`, resolve)).toMatchObject(claims);
  });

  it("refuses other secrets, unknown key IDs, other algorithms and tampered claims", () => {
    const good = signEmbedToken({ claims, kid: "k1", secret });
    const [header, , signature] = good.split(".");
    const otherClaims = Buffer.from(JSON.stringify({ ...claims, vid: "v2" })).toString("base64url");
    const none = Buffer.from(JSON.stringify({ alg: "none", kid: "k1" })).toString("base64url");
    for (const token of [
      signEmbedToken({ claims, kid: "k1", secret: "other" }),
      signEmbedToken({ claims, kid: "k2", secret }),
      signEmbedToken({ claims, kid: "k2", secret: "" }),
      `${header}.${otherClaims}.${signature}`,
      `${none}.${good.split(".")[1]}.`,
      "not-a-token",
      "a.b.c",
    ]) {
      expect(errorCode(() => verifyEmbedToken(token, resolve))).toBe("invalid_token");
    }
  });

  it("tells expired tokens apart from invalid ones", () => {
    const token = signEmbedToken({ claims: { ...claims, exp: 1000 }, kid: "k1", secret });
    expect(errorCode(() => verifyEmbedToken(token, resolve))).toBe("token_expired");
  });
});
