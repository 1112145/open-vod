import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type EmbedTokenErrorCode = "invalid_token" | "token_expired";

/** Thrown when an embed token cannot be trusted or is no longer valid. */
export class EmbedTokenError extends Error {
  constructor(
    readonly code: EmbedTokenErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EmbedTokenError";
  }
}

const EmbedTokenHeaderSchema = z.object({
  alg: z.literal("HS256"),
  kid: z.string().min(1).max(100),
});

const EmbedTokenClaimsSchema = z.object({
  /** Video ID. */
  vid: z.string().min(1).max(100),
  /** Viewer ID in the embedding site's own system. */
  sub: z.string().min(1).max(255),
  /** Watermark text shown over the video. */
  wm: z.string().max(200).optional(),
  /** Expiry, in seconds since the epoch. */
  exp: z.number().int().positive(),
  /** Set by the API for the dashboard's own preview, which may be framed by the dashboard. */
  preview: z.boolean().optional(),
});

export type EmbedTokenClaims = z.infer<typeof EmbedTokenClaimsSchema>;

function encodePart(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodePart(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    throw new EmbedTokenError("invalid_token", "The embed token is malformed");
  }
}

function hmac(signingInput: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(signingInput).digest();
}

/** Signs an embed token: a JWT (HS256) that any JWT library can also produce. */
export function signEmbedToken(params: {
  claims: EmbedTokenClaims;
  kid: string;
  secret: string;
}): string {
  const signingInput = `${encodePart({ alg: "HS256", typ: "JWT", kid: params.kid })}.${encodePart(params.claims)}`;
  return `${signingInput}.${hmac(signingInput, params.secret).toString("base64url")}`;
}

/**
 * Verifies an embed token. `resolveSecret` gets the token's key ID and returns the matching
 * embed secret of the library, or undefined when the library has no such secret.
 */
export function verifyEmbedToken(
  token: string,
  resolveSecret: (kid: string) => string | undefined,
  now: Date = new Date(),
): EmbedTokenClaims {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new EmbedTokenError("invalid_token", "The embed token is malformed");
  }
  const [headerPart, claimsPart, signaturePart] = parts as [string, string, string];

  const header = EmbedTokenHeaderSchema.safeParse(decodePart(headerPart));
  if (!header.success) {
    throw new EmbedTokenError(
      "invalid_token",
      'The embed token must be signed with HS256 and carry a "kid" header',
    );
  }

  const secret = resolveSecret(header.data.kid);
  const signature = Buffer.from(signaturePart, "base64url");
  const expected = hmac(`${headerPart}.${claimsPart}`, secret ?? "");
  if (
    secret === undefined ||
    signature.length !== expected.length ||
    !timingSafeEqual(signature, expected)
  ) {
    throw new EmbedTokenError(
      "invalid_token",
      "The embed token is not signed with an embed secret of this library",
    );
  }

  const claims = EmbedTokenClaimsSchema.safeParse(decodePart(claimsPart));
  if (!claims.success) {
    const fields = claims.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new EmbedTokenError("invalid_token", `The embed token has invalid claims: ${fields}`);
  }
  if (claims.data.exp * 1000 <= now.getTime()) {
    throw new EmbedTokenError("token_expired", "The embed token has expired");
  }
  return claims.data;
}
