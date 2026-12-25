import { type OpenVodClient, OpenVodError, type Video } from "@open-vod/sdk";
import { connectToApi } from "../api.js";
import { createCollectionResolver } from "../import/collections.js";
import { createLimiter } from "../import/limiter.js";
import { type ListedVideo, readList } from "../import/list.js";
import { writeMapping } from "../import/mapping.js";
import { print, say } from "../output.js";
import { readArgs } from "../usage.js";

/** Requests to the API at the same time. The files themselves wait in the queue of the workers. */
const PARALLEL = 4;

/** Adds the captions that the video does not have yet. */
async function addCaptions(client: OpenVodClient, video: Video, item: ListedVideo): Promise<void> {
  const existing = new Set(video.captions.map(({ language }) => language.toLowerCase()));
  for (const { language, label, url } of item.captions ?? []) {
    if (existing.has(language.toLowerCase())) continue;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      await client.videos.setCaptions(video.id, language, {
        content: await response.text(),
        ...(label ? { label } : {}),
      });
    } catch (error) {
      if (error instanceof OpenVodError && error.status === 401) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`captions "${language}" are missing: ${reason}`, { cause: error });
    }
  }
}

export async function importList(args: string[]): Promise<void> {
  const { values, positionals } = readArgs(args, { mapping: { type: "string" } }, ["file"]);
  const list = await readList(positionals[0]!);
  const client = await connectToApi();
  const resolveCollection = await createCollectionResolver(client);
  const videoIds = new Map<string, string>();
  const totals = { imported: 0, existing: 0, failed: 0 };

  const importVideo = async (item: ListedVideo): Promise<void> => {
    const { externalId, title, url, chapters } = item;
    const found = (await client.videos.list({ externalId, limit: 1 })).videos[0];
    const video =
      found ??
      (await client.videos.create({
        title,
        externalId,
        collectionId: item.collection ? await resolveCollection([item.collection]) : null,
        ...(chapters ? { chapters } : {}),
      }));
    videoIds.set(externalId, video.id);
    // A failed one gets the address of this list, since addresses often expire.
    const needsFile = video.status === "created" || video.status === "failed";
    if (needsFile) await client.videos.importFrom(video.id, { url, priority: "bulk" });
    await addCaptions(client, video, item);
    totals[needsFile ? "imported" : "existing"] += 1;
    print(
      needsFile
        ? `imported  ${externalId} -> ${video.id}`
        : `exists    ${externalId} -> ${video.id} (already imported)`,
    );
  };

  // A revoked key would fail for every video, so that ends the whole import.
  let fatal: unknown;
  const limit = createLimiter(PARALLEL);
  await Promise.all(
    list.map((item) =>
      limit(async () => {
        if (fatal) return;
        try {
          await importVideo(item);
        } catch (error) {
          if (error instanceof OpenVodError && error.status === 401) fatal = error;
          totals.failed += 1;
          print(`failed    ${item.externalId}: ${error instanceof Error ? error.message : error}`);
        }
      }),
    ),
  );
  if (values.mapping) {
    const rows = list.flatMap(({ externalId }) => {
      const videoId = videoIds.get(externalId);
      return videoId ? [{ externalId, videoId }] : [];
    });
    await writeMapping(values.mapping, rows);
  }
  if (fatal) throw fatal;
  say(
    `${totals.imported} imported, ${totals.existing} already imported, ${totals.failed} failed.` +
      (totals.imported > 0 ? " The server now fetches the files one after another." : ""),
  );
  if (totals.failed > 0) process.exitCode = 1;
}
