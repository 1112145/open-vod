import assert from "node:assert/strict";
import { open, readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import {
  enqueuePackaging,
  JOB_PRIORITIES,
  MAINTENANCE_QUEUE,
  type RenditionInput,
  uuidv7,
  type VideoRow,
  type VideoVersionRow,
} from "@open-vod/core";
import type { Upload } from "@open-vod/sdk";
import type { OpenVodWorld } from "../steps/world.js";
import { makeLongClip } from "./media.js";
import { waitFor } from "./wait.js";

const SIZES: Record<string, [number, number]> = {
  "360p": [640, 360],
  "480p": [854, 480],
  "720p": [1280, 720],
  "1080p": [1920, 1080],
};

export async function listKeys(
  world: OpenVodWorld,
  bucket: "private" | "media",
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await world.getS3().send(
      new ListObjectsV2Command({
        Bucket: bucket === "private" ? world.s3BucketPrivate : world.s3BucketMedia,
        Prefix: prefix,
        ContinuationToken: token,
      }),
    );
    keys.push(...(page.Contents ?? []).map((item) => item.Key!));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys.sort();
}

export async function readObject(
  world: OpenVodWorld,
  bucket: "private" | "media",
  key: string,
): Promise<{ body: Buffer; cacheControl: string | undefined; contentType: string | undefined }> {
  const res = await world.getS3().send(
    new GetObjectCommand({
      Bucket: bucket === "private" ? world.s3BucketPrivate : world.s3BucketMedia,
      Key: key,
    }),
  );
  return {
    body: Buffer.from(await res.Body!.transformToByteArray()),
    cacheControl: res.CacheControl,
    contentType: res.ContentType,
  };
}

/** Sends parts straight to storage and returns their ETags. Without a file the parts are zeros. */
export async function putParts(
  world: OpenVodWorld,
  upload: Upload,
  partNumbers: number[],
  path?: string,
): Promise<{ partNumber: number; etag: string }[]> {
  const zeros = path ? undefined : Buffer.alloc(upload.partSize);
  const file = path ? await open(path) : undefined;
  const done: { partNumber: number; etag: string }[] = [];
  try {
    const urls = await world.client.uploads.signParts(upload.id, { partNumbers });
    const queue = [...urls];
    const send = async (): Promise<void> => {
      for (let part = queue.shift(); part; part = queue.shift()) {
        const from = (part.partNumber - 1) * upload.partSize;
        const size = Math.min(upload.partSize, upload.fileSize - from);
        const body = file
          ? (await file.read({ buffer: Buffer.alloc(size), position: from })).buffer
          : zeros!.subarray(0, size);
        const res = await fetch(part.url, { method: "PUT", body: new Uint8Array(body) });
        if (!res.ok) throw new Error(`Part ${part.partNumber}: ${res.status} ${await res.text()}`);
        done.push({ partNumber: part.partNumber, etag: res.headers.get("etag")! });
      }
    };
    await Promise.all(Array.from({ length: 4 }, send));
  } finally {
    await file?.close();
  }
  return done.sort((a, b) => a.partNumber - b.partNumber);
}

/** Creates a video and uploads a file for it through the API, the way every client does. */
export async function uploadVideo(
  world: OpenVodWorld,
  path: string,
  { title = basename(path), videoId }: { title?: string; videoId?: string } = {},
): Promise<string> {
  await world.requireLibrary();
  const id = videoId ?? (await world.client.videos.create({ title })).id;
  const upload = await world.client.uploads.open(id, {
    filename: basename(path),
    fileSize: (await stat(path)).size,
    contentType: "video/mp4",
  });
  await putParts(world, upload, upload.remainingPartNumbers ?? range(1, upload.partCount), path);
  world.observedStatus = undefined;
  await world.client.uploads.complete(upload.id, { priority: "interactive" });
  return id;
}

export const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

export async function findVideo(world: OpenVodWorld, id: string): Promise<VideoRow> {
  const res = await world.getPool().query<VideoRow>("SELECT * FROM videos WHERE id = $1", [id]);
  return res.rows[0]!;
}

export async function findVersion(
  world: OpenVodWorld,
  videoId: string,
  version?: number,
): Promise<VideoVersionRow> {
  const res = await world.getPool().query<VideoVersionRow>(
    `SELECT * FROM video_versions WHERE video_id = $1 AND ($2::int IS NULL OR version = $2)
     ORDER BY version DESC LIMIT 1`,
    [videoId, version ?? null],
  );
  return res.rows[0]!;
}

/** Waits for the newest version of a video, and fails at once when it cannot get there. */
export async function waitForVersion(
  world: OpenVodWorld,
  videoId: string,
  status: "ready" | "failed" = "ready",
  timeoutMs = 90_000,
): Promise<VideoVersionRow> {
  return waitFor(
    `video ${videoId} to be ${status}`,
    async () => {
      const version = await findVersion(world, videoId);
      if (version.status === "failed" && status === "ready") {
        throw new Error(`Processing failed: ${version.error_code} ${version.error_message}`);
      }
      return version.status === status && version;
    },
    { timeoutMs },
  );
}

export async function waitForJob(
  world: OpenVodWorld,
  videoId: string,
  queue: string,
  timeoutMs = 60_000,
): Promise<{ id: string; pg_boss_job_id: string }> {
  return waitFor(
    `a ${queue} job of video ${videoId}`,
    async () =>
      (
        await world.getPool().query<{ id: string; pg_boss_job_id: string }>(
          "SELECT id, pg_boss_job_id FROM jobs WHERE video_id = $1 AND queue = $2",
          [videoId, queue],
        )
      ).rows[0],
    { timeoutMs, everyMs: 50 },
  );
}

export interface CleanVideoOptions {
  title?: string;
  renditions?: string[];
  seconds?: number;
  fps?: number;
}

/**
 * A video whose clean renditions are in storage, as the transcode stage leaves them. Encoding is
 * skipped, so long videos are possible in a test.
 */
export async function createCleanVideo(
  world: OpenVodWorld,
  { title = "Video", renditions = ["360p"], seconds = 60, fps = 10 }: CleanVideoOptions = {},
): Promise<string> {
  await world.requireLibrary();
  const { id } = await world.client.videos.create({ title });
  const clean: RenditionInput[] = [];
  for (const name of renditions) {
    const [width, height] = SIZES[name]!;
    const path = await makeLongClip({ width, height, seconds, fps });
    const key = `renditions/${id}/v1/${name}.mp4`;
    await world.getS3().send(
      new PutObjectCommand({ Bucket: world.s3BucketPrivate, Key: key, Body: await readFile(path) }),
    );
    clean.push({ name, key, width, height, frameRate: fps, hasAudio: true });
  }
  const best = clean.at(-1)!;
  const pool = world.getPool();
  await pool.query(
    `INSERT INTO video_versions (id, library_id, video_id, version, status, source_key,
       renditions_prefix, clean_renditions, duration_seconds, width, height, fps, has_audio)
     VALUES ($1, $2, $3, 1, 'processing', $4, $5, $6::jsonb, $7, $8, $9, $10, true)`,
    [
      uuidv7(), world.library.row.id, id, `sources/${id}/original.mp4`, `renditions/${id}/v1/`,
      JSON.stringify(clean), seconds, best.width, best.height, fps,
    ],
  );
  await pool.query(
    "UPDATE videos SET status = 'processing', latest_version_number = 1 WHERE id = $1",
    [id],
  );
  return id;
}

/** Returns the key of the WebVTT file of the seek previews. */
export function waitForPreviews(world: OpenVodWorld, videoId: string): Promise<string> {
  return waitFor("the seek previews", async () => (await findVersion(world, videoId)).previews_key);
}

/** Queues packaging of the newest version, which is the last stage before "ready". */
export async function startPackaging(world: OpenVodWorld, videoId: string): Promise<void> {
  const version = await findVersion(world, videoId);
  await enqueuePackaging(world.getPool(), await world.getBoss(), {
    videoId,
    version: version.version,
    renditions: version.clean_renditions,
    audioTracks: [],
    durationSeconds: version.duration_seconds ?? undefined,
    priority: JOB_PRIORITIES.interactive,
  });
}

/** A video that is ready to play. */
export async function createReadyVideo(
  world: OpenVodWorld,
  name: string,
  options: CleanVideoOptions = {},
): Promise<string> {
  const id = await createCleanVideo(world, { title: name, ...options });
  await startPackaging(world, id);
  await waitForVersion(world, id);
  world.videos.set(name, id);
  return id;
}

/** The housekeeping job, which the worker runs every ten minutes. */
export async function runMaintenanceJob(world: OpenVodWorld): Promise<void> {
  const boss = await world.getBoss();
  // At most one can be waiting, so this may have to wait for a scheduled one first.
  const id = await waitFor("the maintenance queue", () => boss.send(MAINTENANCE_QUEUE, {}));
  await waitFor("the maintenance job", async () => {
    const [job] = await boss.findJobs(MAINTENANCE_QUEUE, { id });
    assert.notEqual(job?.state, "failed");
    return job?.state === "completed";
  });
}
