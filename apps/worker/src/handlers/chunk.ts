import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { ChunkJobDataSchema, stagingBasePrefix, type VideoVersionRow } from "@open-vod/core";
import { encodeChunk, type EncodingPlan } from "../chunks.js";
import { withWorkDir } from "../workdir.js";
import type { HandlerContext, JobHandler } from "./context.js";

/** Longer than any chunk takes: the address is only read while its chunk is encoded. */
const SOURCE_URL_TTL_SECONDS = 24 * 3600;
const RENEW_EVERY_MS = 20_000;

/** Chunks survive a restart of the transcode job, so they are not in the folder of an attempt. */
export function chunkKey(
  version: Pick<VideoVersionRow, "video_id" | "version">,
  index: number,
  rendition: string,
): string {
  const base = stagingBasePrefix("transcode", version.video_id, version.version);
  return `${base}chunks/${index}/${rendition}.mp4`;
}

/**
 * Claims a chunk that nobody works on, encodes it and stores the result. Returns false when there
 * was none left. After a failure the chunk can be claimed again.
 */
export async function encodeNextChunk(
  ctx: HandlerContext,
  params: {
    version: VideoVersionRow;
    plan: EncodingPlan;
    /** A path or address of the source. */
    input: string;
    signal?: AbortSignal | undefined;
    onProgress?: () => Promise<void>;
  },
): Promise<boolean> {
  const { version, plan, input, signal, onProgress } = params;
  const claim = { versionId: version.id, claimId: randomUUID() };
  const index = await ctx.repo.claimChunk(claim);
  if (index === null) return false;

  const renewal = setInterval(() => {
    // A missed renewal is no problem: the claim lasts for several.
    ctx.repo.renewChunk(claim).catch(() => undefined);
  }, RENEW_EVERY_MS);
  try {
    await withWorkDir("chunk", async (outputDir) => {
      await encodeChunk({
        input,
        outputDir,
        plan,
        index,
        signal,
        onProgress: async (percent) => {
          await ctx.repo.renewChunk(claim, percent);
          await onProgress?.();
        },
      });
      for (const { name } of plan.chunked) {
        const filePath = join(outputDir, `${name}.mp4`);
        await ctx.store.uploadFile({
          bucket: ctx.env.S3_BUCKET_PRIVATE,
          key: chunkKey(version, index, name),
          filePath,
          contentType: "video/mp4",
        });
        await rm(filePath);
      }
    });
    await ctx.repo.finishChunk(claim);
  } catch (error) {
    await ctx.repo.releaseChunk(claim).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(renewal);
  }
  return true;
}

/** Helps with a long source: takes one chunk off the worker that encodes it. */
export const handleChunkJob: JobHandler = async (job, _attempt, ctx) => {
  const version = await ctx.repo.requireVersion(ChunkJobDataSchema.parse(job.data));
  const plan = version.encoding_plan as EncodingPlan | null;
  if (!plan || !version.source_key) return { encoded: false };
  // Chunks from different encoders cannot be joined, so leave them to workers of the right kind.
  if (plan.encoder.transcoder !== ctx.env.TRANSCODER) return { encoded: false };
  // Over a signed URL: only the part that is needed is read from a source of many gigabytes.
  const input = await ctx.storage.presignGetObject("private", version.source_key, {
    expiresInSeconds: SOURCE_URL_TTL_SECONDS,
  });
  return { encoded: await encodeNextChunk(ctx, { version, plan, input, signal: job.signal }) };
};
