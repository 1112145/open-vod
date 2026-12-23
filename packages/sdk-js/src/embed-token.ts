export interface EmbedTokenOptions {
  /** The embed secret of the library and its key ID, from the dashboard's settings page. */
  secret: string;
  kid: string;
  videoId: string;
  /** The viewer's ID in your own system. */
  viewerId: string;
  /** Text that moves over the video, such as the viewer's email address. */
  watermark?: string | undefined;
  /** Seconds until the token expires, one hour by default. */
  expiresIn?: number | undefined;
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Signs the token an embed URL needs: a JWT (HS256), so any JWT library can do the same.
 *
 * Call this on your server only. Whoever has the embed secret can watch every video.
 */
export async function signEmbedToken(options: EmbedTokenOptions): Promise<string> {
  const encoder = new TextEncoder();
  const encode = (value: unknown): string => base64url(encoder.encode(JSON.stringify(value)));
  const claims = {
    vid: options.videoId,
    sub: options.viewerId,
    ...(options.watermark !== undefined ? { wm: options.watermark } : {}),
    exp: Math.floor(Date.now() / 1000) + (options.expiresIn ?? 3600),
  };
  const signingInput = `${encode({ alg: "HS256", typ: "JWT", kid: options.kid })}.${encode(claims)}`;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(options.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  return `${signingInput}.${base64url(new Uint8Array(signature))}`;
}
