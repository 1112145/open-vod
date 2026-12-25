import { createHmac, createPrivateKey, type KeyObject, sign } from "node:crypto";
import type { CdnSigning } from "./schemas.js";

export interface CdnSigningOptions {
  signing: Exclude<CdnSigning, "none">;
  /** The secret of `hmac` and `bunny`, or the private key of `cloudfront`. */
  key: string;
  /** Only for `cloudfront`: the ID of the public key that belongs to the private one. */
  keyId?: string | undefined;
}

/** Returns the query that opens every file below a folder of the CDN until the given time. */
export type SignFolder = (folderUrl: string, expiresAt: Date) => string;

/** Reads a PEM key. Env files dislike line breaks, so "\n" and base64 of the whole file work too. */
export function parseSigningPrivateKey(raw: string): KeyObject {
  const text = raw.trim().replaceAll("\\n", "\n");
  const pem = text.startsWith("-----BEGIN") ? text : Buffer.from(text, "base64").toString("utf8");
  try {
    return createPrivateKey(pem);
  } catch {
    throw new Error("must be a private key in PEM format, or base64 of such a file");
  }
}

/** Seconds, rounded down so that a signature never lives longer than its session. */
const unixTime = (date: Date): number => Math.floor(date.getTime() / 1000);

/** open-vod's own format: deploy/cloudflare/verify-segments.js checks it at the edge. */
function signWithHmac(secret: string): SignFolder {
  return (folderUrl, expiresAt) => {
    const path = new URL(folderUrl).pathname;
    const expires = unixTime(expiresAt);
    const signature = createHmac("sha256", secret).update(`${path}\n${expires}`).digest("base64url");
    return new URLSearchParams({ expires: String(expires), path, signature }).toString();
  };
}

/** https://bunny.net/docs/cdn/security/token-authentication/advanced */
function signForBunny(secret: string): SignFolder {
  return (folderUrl, expiresAt) => {
    const path = new URL(folderUrl).pathname;
    const expires = unixTime(expiresAt);
    const digest = createHmac("sha256", secret)
      .update(`${path}${expires}token_path=${path}`)
      .digest("base64url");
    return new URLSearchParams({
      token: `HS256-${digest}`,
      expires: String(expires),
      token_path: path,
    }).toString();
  };
}

/** A custom policy: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-creating-signed-url-custom-policy.html */
function signForCloudFront(privateKey: string, keyId: string): SignFolder {
  const key = parseSigningPrivateKey(privateKey);
  const encode = (data: Buffer): string =>
    data.toString("base64").replaceAll("+", "-").replaceAll("=", "_").replaceAll("/", "~");
  return (folderUrl, expiresAt) => {
    const policy = Buffer.from(
      JSON.stringify({
        Statement: [
          {
            Resource: `${folderUrl}*`,
            Condition: { DateLessThan: { "AWS:EpochTime": unixTime(expiresAt) } },
          },
        ],
      }),
    );
    // CloudFront only knows SHA-1 for these signatures.
    return `Policy=${encode(policy)}&Signature=${encode(sign("sha1", policy, key))}&Key-Pair-Id=${keyId}`;
  };
}

export function createFolderSigner({ signing, key, keyId }: CdnSigningOptions): SignFolder {
  switch (signing) {
    case "hmac":
      return signWithHmac(key);
    case "bunny":
      return signForBunny(key);
    case "cloudfront":
      if (!keyId) throw new Error("CDN_SIGNING_KEY_ID is required");
      return signForCloudFront(key, keyId);
  }
}
