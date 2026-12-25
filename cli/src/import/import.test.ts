import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OpenVodClient, PartUrlRequest, Upload } from "@open-vod/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLimiter } from "./limiter.js";
import { parseList } from "./list.js";
import { formatMapping } from "./mapping.js";
import { externalIdOf, foldersOf, scanFolder, titleOf } from "./scan.js";
import { uploadRemainingParts } from "./upload.js";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "open-vod-import-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe("scanning a folder", () => {
  it("finds videos in sub-folders and reports the rest", async () => {
    await mkdir(path.join(folder, "Module 1/Deep"), { recursive: true });
    await writeFile(path.join(folder, "Module 1/Deep/Lesson 10.MP4"), "a");
    await writeFile(path.join(folder, "Module 1/Lesson 2.mov"), "b");
    await writeFile(path.join(folder, "guide.pdf"), "c");
    await writeFile(path.join(folder, "empty.mp4"), "");
    await writeFile(path.join(folder, ".DS_Store"), "d");
    const { videos, skipped } = await scanFolder(folder);
    expect(videos.map((v) => v.path)).toEqual(["Module 1/Deep/Lesson 10.MP4", "Module 1/Lesson 2.mov"]);
    expect(skipped).toEqual(["empty.mp4", "guide.pdf"]);
    expect(titleOf(videos[0]!)).toBe("Lesson 10");
    expect(foldersOf(videos[0]!)).toEqual(["Module 1", "Deep"]);
  });

  it("recognises a file by its place and content", async () => {
    await writeFile(path.join(folder, "a.mp4"), "same");
    await writeFile(path.join(folder, "b.mp4"), "same");
    const [a, b] = (await scanFolder(folder)).videos;
    const id = await externalIdOf(a!);
    expect(await externalIdOf(a!)).toBe(id);
    expect(await externalIdOf(b!)).not.toBe(id);
    await writeFile(path.join(folder, "a.mp4"), "diff");
    expect(await externalIdOf(a!)).not.toBe(id);
  });
});

describe("mapping files", () => {
  const entries = [{ path: 'A, "B".mp4', videoId: "v1" }];
  it("quotes CSV fields and writes JSON when asked", () => {
    expect(formatMapping("map.csv", entries)).toBe('path,video_id\n"A, ""B"".mp4",v1\n');
    expect(JSON.parse(formatMapping("map.json", entries))).toEqual(entries);
  });

  it("names the column after what the videos had before", () => {
    const entries = [{ externalId: "old-1", videoId: "v1" }];
    expect(formatMapping("map.csv", entries)).toBe("external_id,video_id\nold-1,v1\n");
  });
});

describe("a list of videos from another host", () => {
  const video = { externalId: "a", title: "One", url: "https://example.com/a.mp4" };
  const parse = (list: unknown) => () => parseList(JSON.stringify(list));

  it("is taken as it is", () => {
    expect(parse([video])()).toEqual([video]);
  });

  it("explains mistakes", () => {
    expect(() => parseList("[")).toThrow("not valid JSON");
    expect(parse({ videos: [] })).toThrow("must be a JSON array");
    expect(parse([null])).toThrow('Video 1 of the list has no "externalId"');
    expect(parse([video, { ...video, externalId: "b", url: " " }])).toThrow('Video 2 of the list has no "url"');
    expect(parse([{ ...video, chapters: "one" }])).toThrow('"chapters" must be an array');
    expect(parse([{ ...video, captions: [{ language: "en" }] }])).toThrow('captions need "language" and "url"');
    expect(parse([video, video])).toThrow('The list has "a" more than once');
  });
});

describe("the limiter", () => {
  it("never runs more tasks than allowed", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        limit(async () => {
          most = Math.max(most, (running += 1));
          await new Promise((resolve) => setTimeout(resolve, 2));
          running -= 1;
        }),
      ),
    );
    expect(most).toBe(2);
  });
});

describe("uploading parts", () => {
  async function run(answer: (part: string, attempt: number) => number) {
    const received = new Map<string, string>();
    const attempts = new Map<string, number>();
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const part = req.url!.slice(1);
        const attempt = (attempts.get(part) ?? 0) + 1;
        attempts.set(part, attempt);
        const status = answer(part, attempt);
        if (status === 200) received.set(part, Buffer.concat(chunks).toString());
        res.writeHead(status).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await writeFile(path.join(folder, "a.mp4"), "aaaabbbbcc");
    const file = (await scanFolder(folder)).videos[0]!;
    const client = {
      uploads: {
        signParts: async (_id: string, { partNumbers: [partNumber] }: PartUrlRequest) => [
          { partNumber, url: `http://127.0.0.1:${port}/${partNumber}`, expiresAt: "" },
        ],
      },
    } as unknown as OpenVodClient;
    const upload = { id: "u", partSize: 4, partCount: 3, remainingPartNumbers: [2, 3] } as Upload;
    try {
      await uploadRemainingParts(
        { client, network: "public", limit: createLimiter(2), retryDelayMs: 1 },
        upload,
        file,
      );
    } finally {
      server.close();
    }
    return { received, attempts };
  }

  it("sends only what is missing and retries when storage is busy", async () => {
    const { received, attempts } = await run((part, n) => (part === "2" && n < 3 ? 503 : 200));
    expect(Object.fromEntries(received)).toEqual({ "2": "bbbb", "3": "cc" });
    expect(attempts.get("2")).toBe(3);
  });

  it("gives up at once when storage refuses for good", async () => {
    await expect(run(() => 400)).rejects.toThrow("status 400");
  });
});
