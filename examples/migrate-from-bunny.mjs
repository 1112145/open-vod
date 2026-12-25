#!/usr/bin/env node
// Writes the list of a Bunny Stream library for `open-vod import-list`. See docs/migration.md.
//
//   BUNNY_LIBRARY_ID=12345 BUNNY_API_KEY=… BUNNY_CDN_URL=https://vz-….b-cdn.net \
//     node migrate-from-bunny.mjs > videos.json

const FINISHED = 4;

function setting(name, fallback) {
  const value = process.env[name]?.trim() || fallback;
  if (!value) {
    console.error(`Set ${name}`);
    process.exit(2);
  }
  return value.replace(/\/+$/, "");
}

const libraryId = setting("BUNNY_LIBRARY_ID");
const apiKey = setting("BUNNY_API_KEY");
const cdnUrl = setting("BUNNY_CDN_URL");
const apiUrl = setting("BUNNY_API_URL", "https://video.bunnycdn.com");

async function readAll(what) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const url = `${apiUrl}/library/${libraryId}/${what}?page=${page}&itemsPerPage=100`;
    const response = await fetch(url, { headers: { AccessKey: apiKey, Accept: "application/json" } });
    if (!response.ok) throw new Error(`Bunny answered ${response.status} to ${url}`);
    const answer = await response.json();
    items.push(...(answer.items ?? []));
    if (!answer.items?.length || items.length >= answer.totalItems) return items;
  }
}

/** The best file that Bunny still has of a video. */
function fileOf(video) {
  if (video.hasOriginal) return "original";
  if (!video.hasMP4Fallback) return null;
  const heights = (video.availableResolutions ?? "")
    .split(",")
    .map((name) => Number.parseInt(name, 10))
    .filter((height) => height > 0)
    .sort((a, b) => b - a);
  // Bunny makes MP4 files up to 1080p, unless the library has a single, larger resolution.
  const height = heights.find((value) => value <= 1080) ?? heights[0];
  return height ? `play_${height}p.mp4` : null;
}

const collections = new Map((await readAll("collections")).map(({ guid, name }) => [guid, name]));
const list = [];
let skipped = 0;
for (const video of await readAll("videos")) {
  const file = video.status === FINISHED ? fileOf(video) : null;
  if (!file) {
    skipped += 1;
    const reason = video.status === FINISHED ? "has no original and no MP4 file" : "is not finished";
    console.error(`skipped ${video.guid} "${video.title}": it ${reason}`);
    continue;
  }
  list.push({
    externalId: video.guid,
    title: video.title,
    url: `${cdnUrl}/${video.guid}/${file}`,
    collection: collections.get(video.collectionId) ?? null,
    chapters: (video.chapters ?? []).map(({ start, title }) => ({ start, title: title.slice(0, 200) })),
    captions: (video.captions ?? []).map(({ srclang, label }) => ({
      language: srclang,
      ...(label ? { label } : {}),
      url: `${cdnUrl}/${video.guid}/captions/${srclang}.vtt`,
    })),
  });
}
process.stdout.write(`${JSON.stringify(list, null, 2)}\n`);
console.error(`${list.length} videos in the list, ${skipped} skipped`);
