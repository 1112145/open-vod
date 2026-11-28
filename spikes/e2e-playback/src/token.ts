// Embed tokens: JWT HS256 signed with the library's embed secret. Claims: vid, sub, wm, exp.
import { createHmac, timingSafeEqual } from "node:crypto";

export interface EmbedClaims {
  vid: string;
  sub?: string;
  wm?: string;
  exp: number;
}

export class TokenError extends Error {}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signEmbedToken(claims: EmbedClaims, secret: string, kid = "k1"): string {
  const head = encode({ alg: "HS256", typ: "JWT", kid });
  const body = encode(claims);
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

export function verifyEmbedToken(token: string, secret: string, now = Date.now()): EmbedClaims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new TokenError("malformed_token");
  const [head, body, sig] = parts;
  let header: { alg?: string };
  let claims: Partial<EmbedClaims>;
  try {
    header = JSON.parse(Buffer.from(head, "base64url").toString());
    claims = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    throw new TokenError("malformed_token");
  }
  if (header.alg !== "HS256") throw new TokenError("unsupported_alg");
  const expected = createHmac("sha256", secret).update(`${head}.${body}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new TokenError("invalid_signature");
  if (typeof claims.vid !== "string" || !claims.vid) throw new TokenError("missing_vid");
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) throw new TokenError("token_expired");
  return claims as EmbedClaims;
}
