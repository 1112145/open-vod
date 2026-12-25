import { join } from "node:path";
import {
  countContentKeys,
  IMMUTABLE_CACHE_CONTROL,
  mediaTargetPrefix,
  PackageJobDataSchema,
  type PackagedRendition,
  parseMasterKey,
  type RenditionInput,
  renderMasterPlaylist,
  stagingBasePrefix,
  type VideoVersionRow,
} from "@open-vod/core";
import { packageRenditionToHls } from "../ffmpeg.js";
import type { VersionRef } from "../repository.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { HandlerContext, JobHandler } from "./context.js";

const PLAYLIST_CONTENT_TYPE = "application/vnd.apple.mpegurl";

/** Turns one clean rendition into encrypted HLS in the media bucket, completely or not at all. */
export async function packageRendition(
  ctx: HandlerContext,
  params: {
    ref: VersionRef;
    version: VideoVersionRow;
    rendition: Omit<RenditionInput, "key">;
    inputPath: string;
    attemptId: string;
    durationSeconds?: number | undefined;
    keyRotationSegments?: number | undefined;
    signal?: AbortSignal | undefined;
    onProgress?: ((percent: number) => void | Promise<void>) | undefined;
  },
): Promise<PackagedRendition> {
  const { version, rendition } = params;
  const { videoId, version: number } = params.ref;
  const masterKey = parseMasterKey(ctx.env.KEY_ENCRYPTION_KEY);
  const rotationSegments =
    params.keyRotationSegments ??
    ((await ctx.repo.findKeyRotation(version.library_id)) || ctx.env.KEY_ROTATION_SEGMENTS);
  const session = new StagedOutputSession(
    ctx.store,
    ctx.env.S3_BUCKET_MEDIA,
    stagingBasePrefix("package", videoId, number),
    params.attemptId,
    `${mediaTargetPrefix(videoId, number)}${rendition.name}/`,
  );

  const { result } = await runWithStagingPrefix(session, (staging) =>
    withWorkDir("package", async (workDir) => {
      const { playlistTemplate, ...packaged } = await packageRenditionToHls({
        ...rendition,
        inputPath: params.inputPath,
        workDir: join(workDir, "segments"),
        durationSeconds: params.durationSeconds,
        rotationSegments,
        loadContentKeys: (segmentCount) =>
          ctx.repo.loadContentKeys(version, {
            count: countContentKeys(segmentCount, rotationSegments),
            rotationSegments,
            masterKey,
          }),
        onSegment: async (filename, encryptedBytes) => {
          await staging.putObject(filename, encryptedBytes, {
            contentType: "video/mp2t",
            cacheControl: IMMUTABLE_CACHE_CONTROL,
          });
        },
        signal: params.signal,
        onProgress: params.onProgress,
      });
      await staging.putObject("index.m3u8", playlistTemplate, {
        contentType: PLAYLIST_CONTENT_TYPE,
      });
      return packaged;
    }),
  );
  return result;
}

/** Packages every clean rendition, lowest first. Each one can be played as soon as it is done. */
export const handlePackageJob: JobHandler = async (job, attempt, ctx) => {
  const data = PackageJobDataSchema.parse(job.data);
  const version = await ctx.repo.requireVersion(data);
  const mediaPrefix = mediaTargetPrefix(data.videoId, data.version);
  const pixelsOf = (rendition: RenditionInput): number => rendition.width * rendition.height;
  const inputs = [...data.renditions].sort((a, b) => pixelsOf(a) - pixelsOf(b));

  // Bigger renditions take longer, so they count for more of the progress.
  const totalPixels = inputs.reduce((sum, rendition) => sum + pixelsOf(rendition), 0);
  let donePixels = 0;
  const renditions: PackagedRendition[] = [];

  for (const [index, rendition] of inputs.entries()) {
    const pixels = pixelsOf(rendition);
    // Viewers may be playing these already, so they are never written twice.
    const published = version.renditions.find(({ name }) => name === rendition.name);
    const packaged =
      published ??
      (await withWorkDir("package", async (workDir) => {
        const inputPath = join(workDir, "rendition.mp4");
        await ctx.store.downloadFile({
          bucket: ctx.env.S3_BUCKET_PRIVATE,
          key: rendition.key,
          filePath: inputPath,
        });
        return packageRendition(ctx, {
          ref: data,
          version,
          rendition,
          inputPath,
          attemptId: attempt.attemptId,
          durationSeconds: data.durationSeconds,
          keyRotationSegments: data.keyRotationSegments,
          signal: job.signal,
          onProgress: (percent) =>
            ctx.repo.updateJobProgress(
              data,
              "package",
              (100 * (donePixels + (pixels * percent) / 100)) / totalPixels,
            ),
        });
      }));
    renditions.push(packaged);
    donePixels += pixels;
    if (data.markVideoReady && !published && index < inputs.length - 1) {
      await ctx.repo.publishRenditions(data, { mediaPrefix, renditions, isComplete: false });
    }
  }

  await ctx.store.putObject({
    bucket: ctx.env.S3_BUCKET_MEDIA,
    key: `${mediaPrefix}master.m3u8`,
    body: renderMasterPlaylist(renditions, (rendition) => `${rendition.name}/index.m3u8`),
    contentType: PLAYLIST_CONTENT_TYPE,
  });
  if (data.markVideoReady) {
    await ctx.repo.publishRenditions(data, { mediaPrefix, renditions, isComplete: true });
  }
  return { mediaPrefix, renditions: renditions.map(({ name, segments }) => ({ name, segments })) };
};
