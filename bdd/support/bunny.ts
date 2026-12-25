import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface BunnyVideo {
  id: string;
  title: string;
  collection: string;
  has: string;
}

export interface BunnyServer {
  port: number;
  /** Files that the CDN does not have, for example "/aaa-01/original". */
  missing: Set<string>;
  close: () => Promise<void>;
}

export const BUNNY_LIBRARY = "4711";
export const BUNNY_KEY = "bunny-key";

/** The parts of Bunny Stream's API and CDN that the example script and an import use. */
export async function startBunny(videos: BunnyVideo[], clip: string): Promise<BunnyServer> {
  const file = await readFile(clip);
  const names = [...new Set(videos.map((video) => video.collection).filter(Boolean))];
  const answers: Record<string, unknown[]> = {
    collections: names.map((name) => ({ guid: `collection-${name}`, name })),
    videos: videos.map(({ id, title, collection, has }) => ({
      guid: id,
      title,
      status: 4,
      collectionId: collection ? `collection-${collection}` : "",
      hasOriginal: has.includes("original"),
      hasMP4Fallback: has.includes("MP4"),
      availableResolutions: "240p,360p,1440p",
      captions: has.includes("captions") ? [{ srclang: "en", label: "English" }] : [],
      chapters: has.includes("chapter") ? [{ title: "Start", start: 1, end: 2 }] : [],
    })),
  };
  const missing = new Set<string>();

  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://bunny.test");
    const [, what] = new RegExp(`^/library/${BUNNY_LIBRARY}/(\\w+)$`).exec(url.pathname) ?? [];
    if (what) {
      if (req.headers.accesskey !== BUNNY_KEY) return void res.writeHead(401).end();
      // One per page, so that whoever reads only the first page is found out.
      const page = Number(url.searchParams.get("page"));
      const items = answers[what]!.slice(page - 1, page);
      const answer = { totalItems: answers[what]!.length, currentPage: page, itemsPerPage: 1, items };
      return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
    }
    const [, id, name] = url.pathname.split(/\/(.*?)\/(.*)/);
    const has = videos.find((video) => video.id === id)?.has ?? "";
    if (missing.has(url.pathname)) return void res.writeHead(404).end();
    if (has.includes("captions") && name === "captions/en.vtt") {
      return void res.end("WEBVTT\n\n00:00.000 --> 00:01.000\nHello from Bunny\n");
    }
    const isFile =
      (has.includes("original") && name === "original") ||
      (has.includes("MP4") && name === "play_360p.mp4");
    if (!isFile) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": file.length });
    res.end(file);
  });
  await new Promise<void>((done) => server.listen(0, "0.0.0.0", done));
  return {
    port: (server.address() as AddressInfo).port,
    missing,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
