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

export interface EmbedSignerOptions extends Pick<EmbedTokenOptions, "secret" | "kid"> {
  /** Trusted PUBLIC_PLAYER_URL from server configuration. */
  playerUrl: string;
  library: string;
}

/** Server only. Check the viewer's access before signing the URL stored for a video. */
export class OpenVodEmbedSigner {
  private readonly prefix: string;
  private readonly kid: string;
  private readonly secret: string;

  constructor(options: EmbedSignerOptions) {
    const player = new URL(options.playerUrl);
    if (
      !["https:", "http:"].includes(player.protocol) ||
      player.username || player.password || player.search || player.hash ||
      !options.library || !options.kid || !options.secret
    ) {
      throw new Error("Invalid embed signer configuration");
    }
    this.prefix = `${player.href.replace(/\/$/, "")}/embed/${encodeURIComponent(options.library)}/`;
    this.kid = options.kid;
    this.secret = options.secret;
  }

  async createSignedEmbed(
    embedUrl: string,
    viewer: Pick<EmbedTokenOptions, "viewerId" | "watermark" | "expiresIn">,
  ): Promise<string> {
    const videoId = embedUrl.slice(this.prefix.length);
    if (!embedUrl.startsWith(this.prefix) || !/^[a-zA-Z0-9_-]{1,100}$/.test(videoId)) {
      throw new Error("Expected a plain embed URL for the configured player and library");
    }
    if (!viewer.viewerId || viewer.viewerId.length > 255 || (viewer.watermark?.length ?? 0) > 200) {
      throw new Error("Invalid embed viewer");
    }
    if (viewer.expiresIn !== undefined && (!Number.isSafeInteger(viewer.expiresIn) || viewer.expiresIn <= 0)) {
      throw new Error("Expected a positive lifetime in seconds");
    }
    const token = await signEmbedToken({ ...viewer, videoId, kid: this.kid, secret: this.secret });
    const src = embedUrl.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    return `<iframe src="${src}?token=${token}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen height="600px" style="display: block; width: 100%; border: 0;"></iframe>`;
  }
}
