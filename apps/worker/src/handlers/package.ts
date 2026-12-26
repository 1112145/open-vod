import { join } from "node:path";
import {
  type AudioInput,
  countContentKeys,
  IMMUTABLE_CACHE_CONTROL,
  mediaTargetPrefix,
  PackageJobDataSchema,
  type PackagedAudio,
  type PackagedRendition,
  parseMasterKey,
  type RenditionInput,
  renderMasterPlaylist,
  stagingBasePrefix,
  type VideoVersionRow,
} from "@open-vod/core";
import { packageAudioToHls, packageRenditionToHls } from "../ffmpeg.js";
import type { VersionRef } from "../repository.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { HandlerContext, JobHandler } from "./context.js";

const PLAYLIST_CONTENT_TYPE = "application/vnd.apple.mpegurl";

interface PackagingParams {
  ref: VersionRef;
  version: VideoVersionRow;
  inputPath: string;
  attemptId: string;
  durationSeconds?: number | undefined;
  keyRotationSegments?: number | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((percent: number) => void | Promise<void>) | undefined;
}

/** Puts encrypted HLS in a folder of the media bucket, completely or not at all. */
async function packageIntoFolder<Result extends { playlistTemplate: string }>(
  ctx: HandlerContext,
  params: PackagingParams & { name: string },
  packageToHls: (
    common: Omit<Parameters<typeof packageAudioToHls>[0], "offsetSeconds">,
  ) => Promise<Result>,
): Promise<Omit<Result, "playlistTemplate">> {
  const { version, name } = params;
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
    `${mediaTargetPrefix(videoId, number)}${name}/`,
  );

  const { result } = await runWithStagingPrefix(session, (staging) =>
    withWorkDir("package", async (workDir) => {
      const { playlistTemplate, ...packaged } = await packageToHls({
        name,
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

/** Turns one clean rendition into encrypted HLS. */
export function packageRendition(
  ctx: HandlerContext,
  { rendition, ...params }: PackagingParams & { rendition: Omit<RenditionInput, "key"> },
): Promise<PackagedRendition> {
  return packageIntoFolder(ctx, { ...params, name: rendition.name }, (common) =>
    packageRenditionToHls({ ...rendition, ...common }),
  );
}

/** Packages the sound tracks that are not in the renditions. */
async function packageAudioTracks(
  ctx: HandlerContext,
  tracks: readonly AudioInput[],
  params: Omit<PackagingParams, "inputPath" | "onProgress">,
): Promise<PackagedAudio[]> {
  const packaged: PackagedAudio[] = [];
  for (const { name, key, language, label, offsetSeconds } of tracks) {
    if (key === null) {
      packaged.push({ name, language, label, isInVideo: true, bandwidth: 0, averageBandwidth: 0 });
      continue;
    }
    const { bandwidth, averageBandwidth } = await withWorkDir("package", async (workDir) => {
      const inputPath = join(workDir, "audio.m4a");
      await ctx.store.downloadFile({ bucket: ctx.env.S3_BUCKET_PRIVATE, key, filePath: inputPath });
      return packageIntoFolder(ctx, { ...params, name, inputPath }, (common) =>
        packageAudioToHls({ ...common, offsetSeconds }),
      );
    });
    packaged.push({ name, language, label, isInVideo: false, bandwidth, averageBandwidth });
  }
  return packaged;
}

/** Packages every clean rendition, lowest first. Each one can be played as soon as it is done. */
export const handlePackageJob: JobHandler = async (job, attempt, ctx) => {
  const data = PackageJobDataSchema.parse(job.data);
  const version = await ctx.repo.requireVersion(data);
  const mediaPrefix = mediaTargetPrefix(data.videoId, data.version);
  const pixelsOf = (rendition: RenditionInput): number => rendition.width * rendition.height;
  const inputs = [...data.renditions].sort((a, b) => pixelsOf(a) - pixelsOf(b));

  // First, because it is quick: whatever is published then has every language. Viewers may be
  // playing them already after a retry, so they are never written twice.
  const audioTracks =
    version.audio_tracks.length > 0
      ? version.audio_tracks
      : await packageAudioTracks(ctx, data.audioTracks, {
          ref: data,
          version,
          attemptId: attempt.attemptId,
          durationSeconds: data.durationSeconds,
          keyRotationSegments: data.keyRotationSegments,
          signal: job.signal,
        });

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
      await ctx.repo.publishRenditions(data, { mediaPrefix, renditions, audioTracks, isComplete: false });
    }
  }

  await ctx.store.putObject({
    bucket: ctx.env.S3_BUCKET_MEDIA,
    key: `${mediaPrefix}master.m3u8`,
    body: renderMasterPlaylist(renditions, ({ name }) => `${name}/index.m3u8`, audioTracks),
    contentType: PLAYLIST_CONTENT_TYPE,
  });
  if (data.markVideoReady) {
    await ctx.repo.publishRenditions(data, { mediaPrefix, renditions, audioTracks, isComplete: true });
  }
  return { mediaPrefix, renditions: renditions.map(({ name, segments }) => ({ name, segments })) };
};
