import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { OpenVodWorld } from "../steps/world.js";
import { embedUrl, HOST_SCRIPT } from "./playback.js";

export interface SiteOptions {
  viewer: string;
  /** Seconds until the token in the page expires. Tokens it asks for later last an hour. */
  expiresIn?: number;
}

/**
 * Serves a site of a customer: a page with the embed code of docs/embedding.md, and a back end
 * that signs tokens. For browsers whose requests a test cannot answer itself.
 */
export async function startSite(
  world: OpenVodWorld,
  videoId: string,
  { viewer, expiresIn = 3600 }: SiteOptions,
): Promise<string> {
  const server = createServer((req, res) => {
    if (req.url === "/token") {
      res.end(world.signToken(videoId, { viewer }));
      return;
    }
    const src = embedUrl(world, videoId, world.signToken(videoId, { viewer, expiresIn }));
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <body style="margin: 0">
      <iframe
        id="player-frame"
        src="${src.href.replaceAll("&", "&amp;")}"
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowfullscreen
        style="width: 100%; aspect-ratio: 16 / 9; border: 0"
      ></iframe>
      <script>window.newToken = async () => (await fetch("/token")).text();</script>
      <script>${HOST_SCRIPT}</script>`);
  });
  await new Promise<void>((done) => server.listen(0, done));
  world.cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}
