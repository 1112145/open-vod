import { join } from "node:path";
import {
  countContentKeys,
  IMMUTABLE_CACHE_CONTROL,
  mediaTargetPrefix,
  PackageJobDataSchema,
  type PackagedRendition,
  parseMasterKey,
  renderMasterPlaylist,
  stagingBasePrefix,
} from "@open-vod/core";
import { packageRenditionToHls } from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { JobHandler } from "./context.js";

const PLAYLIST_CONTENT_TYPE = "application/vnd.apple.mpegurl";

/** Turns clean renditions into encrypted HLS in the media bucket and makes the version playable. */
export const handlePackageJob: JobHandler = async (job, attempt, ctx) => {
  const data = PackageJobDataSchema.parse(job.data);
  const version = await ctx.repo.requireVersion(data);
  const masterKey = parseMasterKey(ctx.env.KEY_ENCRYPTION_KEY);
  const rotationSegments =
    data.keyRotationSegments ??
    ((await ctx.repo.findKeyRotation(version.library_id)) || ctx.env.KEY_ROTATION_SEGMENTS);

  const mediaPrefix = mediaTargetPrefix(data.videoId, data.version);
  const session = new StagedOutputSession(
    ctx.store,
    ctx.env.S3_BUCKET_MEDIA,
    stagingBasePrefix("package", data.videoId, data.version),
    attempt.attemptId,
    mediaPrefix,
  );

  const { result: renditions } = await runWithStagingPrefix(session, async (staging) => {
    const packaged: PackagedRendition[] = [];
    // Bigger renditions take longer, so they count for more of the progress.
    const totalPixels = data.renditions.reduce((sum, r) => sum + r.width * r.height, 0);
    let donePixels = 0;

    for (const rendition of data.renditions) {
      const pixels = rendition.width * rendition.height;
      const { playlistTemplate, ...result } = await withWorkDir("package", async (workDir) => {
        const inputPath = join(workDir, "rendition.mp4");
        await ctx.store.downloadFile({
          bucket: ctx.env.S3_BUCKET_PRIVATE,
          key: rendition.key,
          filePath: inputPath,
        });
        return packageRenditionToHls({
          inputPath,
          workDir: join(workDir, "segments"),
          name: rendition.name,
          width: rendition.width,
          height: rendition.height,
          frameRate: rendition.frameRate,
          hasAudio: rendition.hasAudio,
          durationSeconds: data.durationSeconds,
          rotationSegments,
          loadContentKeys: (segmentCount) =>
            ctx.repo.loadContentKeys(version, {
              count: countContentKeys(segmentCount, rotationSegments),
              rotationSegments,
              masterKey,
            }),
          onSegment: async (filename, encryptedBytes) => {
            await staging.putObject(`${rendition.name}/${filename}`, encryptedBytes, {
              contentType: "video/mp2t",
              cacheControl: IMMUTABLE_CACHE_CONTROL,
            });
          },
          signal: job.signal,
          onProgress: (percent) =>
            ctx.repo.updateJobProgress(
              data,
              "package",
              (100 * (donePixels + (pixels * percent) / 100)) / totalPixels,
            ),
        });
      });
      await staging.putObject(`${rendition.name}/index.m3u8`, playlistTemplate, {
        contentType: PLAYLIST_CONTENT_TYPE,
      });
      packaged.push(result);
      donePixels += pixels;
    }

    await staging.putObject(
      "master.m3u8",
      renderMasterPlaylist(packaged, (rendition) => `${rendition.name}/index.m3u8`),
      { contentType: PLAYLIST_CONTENT_TYPE },
    );
    return packaged;
  });

  if (data.markVideoReady) {
    await ctx.repo.finalizeVersion(data, { mediaPrefix, renditions });
  }
  return { mediaPrefix, renditions: renditions.map(({ name, segments }) => ({ name, segments })) };
};
