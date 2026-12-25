import type { OpenVodWorld } from "../steps/world.js";
import { type CleanVideoOptions, createReadyVideo } from "./videos.js";

export const IFRAME = `<iframe id="player-frame" src="{src}" width="960" height="540"
  allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>`;

/**
 * Drives the player with bare player.js messages, as an LMS that knows nothing about open-vod
 * does, and hands out new tokens when the player asks for one.
 */
export const HOST_SCRIPT = `
  window.events = [];
  const frame = document.getElementById("player-frame");
  window.send = (method, value, listener) => frame.contentWindow.postMessage(
    JSON.stringify({ context: "player.js", version: "0.0.11", method, value, listener }), "*");
  addEventListener("message", async (event) => {
    const data = JSON.parse(event.data);
    if (data.context === "open-vod" && data.type === "token-request") {
      const token = await window.newToken();
      frame.contentWindow.postMessage(
        JSON.stringify({ context: "open-vod", type: "token", id: data.id, token }), "*");
      return;
    }
    if (data.context !== "player.js" || data.event === undefined) return;
    window.events.push({ event: data.event, value: data.value });
    if (data.event === "ready" && !window.isReady) {
      window.isReady = true;
      for (const name of ["play", "pause", "timeupdate", "ended"]) send("addEventListener", name, name);
    }
  });`;

export interface HostEvent {
  event: string;
  value?: { seconds: number; duration: number };
}

export interface HostPageOptions {
  origin?: string;
  token?: string;
  params?: Record<string, string>;
  /** The iframe as a site would paste it, with {src} for the address. */
  html?: string;
}

export function embedUrl(world: OpenVodWorld, videoId: string, token: string): URL {
  const url = new URL(`/embed/${world.library.row.slug}/${videoId}`, world.playerUrl);
  url.searchParams.set("token", token);
  return url;
}

/** Opens a page of another site that embeds the video. */
export async function openHostPage(
  world: OpenVodWorld,
  videoId: string,
  options: HostPageOptions = {},
): Promise<void> {
  const origin = options.origin ?? world.pageOrigin;
  const src = embedUrl(world, videoId, options.token ?? world.signToken(videoId));
  for (const [name, value] of Object.entries(options.params ?? {})) src.searchParams.set(name, value);
  const html = (options.html ?? IFRAME).replace("{src}", src.href);

  const page = await world.openPage();
  world.tokenRequests = 0;
  await page.exposeFunction("newToken", () => {
    world.tokenRequests += 1;
    return world.signToken(videoId);
  }).catch(() => undefined); // The page already has it when it opens a second video.
  await page.unroute(`${origin}/**`);
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body style="margin:0">${html}<script>${HOST_SCRIPT}</script>`,
    }),
  );
  await page.goto(`${origin}/lesson`);
}

export async function pressPlay(world: OpenVodWorld): Promise<void> {
  await world.player.getByRole("button", { name: /^(Play|Phát)$/ }).first().click();
}

export async function sendToPlayer(
  world: OpenVodWorld,
  method: string,
  value?: unknown,
): Promise<void> {
  const page = world.page!;
  await page.waitForFunction(() => (window as unknown as { isReady?: boolean }).isReady === true);
  await page.evaluate(
    ([name, argument]) =>
      (window as unknown as { send: (method: string, value: unknown) => void }).send(
        name as string,
        argument,
      ),
    [method, value] as const,
  );
}

export const hostEvents = (world: OpenVodWorld): Promise<HostEvent[]> =>
  world.page!.evaluate(() => (window as unknown as { events: HostEvent[] }).events);

const shared = new Map<string, { library: OpenVodWorld["library"]; videoId: string }>();

/** Reuses a ready video between scenarios that only watch it, because long videos take a while. */
export async function useSharedVideo(
  world: OpenVodWorld,
  name: string,
  options: CleanVideoOptions,
  { strictMode = false } = {},
): Promise<string> {
  const key = JSON.stringify({ ...options, strictMode });
  let entry = shared.get(key);
  if (!entry) {
    const library = await world.createLibrary();
    await world.allowOrigins(world.pageOrigin);
    await world.getPool().query("UPDATE libraries SET strict_mode = $2 WHERE id = $1", [
      library.row.id,
      strictMode,
    ]);
    entry = { library, videoId: await createReadyVideo(world, name, options) };
    shared.set(key, entry);
  }
  world.library = entry.library;
  world.videos.set(name, entry.videoId);
  world.currentVideoId = entry.videoId;
  return entry.videoId;
}
