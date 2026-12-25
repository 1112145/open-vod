// A Cloudflare Worker for CDN_SIGNING=hmac. It answers segments only when their URL carries a valid
// signature, and leaves the rest of the media bucket public, such as poster images.
//
// Route:  media.example.com/videos/*
// Secret: SIGNING_KEY, the same value as CDN_SIGNING_KEY
//
// See docs/cdn.md. The signature is HMAC-SHA256(key, path + "\n" + expires) in base64url, where
// `path` is the folder that it opens.

const encoder = new TextEncoder();

function fromBase64Url(text) {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function isValid(url, secret) {
  const path = url.searchParams.get("path") ?? "";
  const expires = url.searchParams.get("expires") ?? "";
  if (!path.endsWith("/") || !url.pathname.startsWith(path)) return false;
  if (!/^\d+$/.test(expires) || Number(expires) * 1000 <= Date.now()) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  try {
    const signature = fromBase64Url(url.searchParams.get("signature") ?? "");
    return await crypto.subtle.verify("HMAC", key, signature, encoder.encode(`${path}\n${expires}`));
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "OPTIONS" && !(await isValid(url, env.SIGNING_KEY))) {
      return new Response("This address is not signed, or its signature has expired\n", {
        status: 403,
        // Lets the player see the status, so it can ask for a new signature.
        headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }
    // Without the query, so that all viewers share one copy in the cache.
    url.search = "";
    return fetch(new Request(url, request));
  },
};
