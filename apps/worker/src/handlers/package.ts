import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  IMMUTABLE_CACHE_CONTROL,
  PackageJobDataSchema,
  mediaTargetPrefix,
  stagingBasePrefix,
} from "@open-vod/core";
import { type PackagedRenditionResult, packageRenditionToHls } from "../ffmpeg.js";
import { StagedOutputSession, runWithStagingPrefix } from "../storage.js";
import type { JobHandler } from "./context.js";

function buildMasterPlaylist(renditions: readonly PackagedRenditionResult[]): string {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const r of renditions) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.averageBandwidth},RESOLUTION=${r.width}x${r.height},CODECS="${r.codecs}"`,
    );
    lines.push(`${r.name}/index.m3u8`);
  }
  return `${lines.join("\n")}\n`;
}

export const handlePackageJob: JobHandler = async (job, attempt, ctx) => {
  const data = PackageJobDataSchema.parse(job.data);
  const workDir = await mkdtemp(join(tmpdir(), "ovod-package-"));

  try {
    const targetPrefix = mediaTargetPrefix(data.videoId, data.version);
    const session = new StagedOutputSession(
      ctx.store,
      ctx.env.S3_BUCKET_MEDIA,
      stagingBasePrefix("package", data.videoId, data.version),
      attempt.attemptId,
      targetPrefix,
    );

    // Generated strictly in memory; never written to object storage.
    const contentKey = randomBytes(16);

    const { result: packaged } = await runWithStagingPrefix(session, async (staging) => {
      const results: PackagedRenditionResult[] = [];
      const total = data.renditions.length;

      for (const [index, rendition] of data.renditions.entries()) {
        const inputPath = join(workDir, `${rendition.name}.mp4`);
        await ctx.store.downloadFile({
          bucket: ctx.env.S3_BUCKET_PRIVATE,
          key: rendition.key,
          filePath: inputPath,
        });

        const segDir = join(workDir, rendition.name);
        const res = await packageRenditionToHls({
          inputPath,
          workDir: segDir,
          name: rendition.name,
          width: rendition.width,
          height: rendition.height,
          hasAudio: rendition.hasAudio,
          durationSeconds: data.durationSeconds,
          contentKey,
          signal: job.signal,
          onProgress: async (percent) => {
            const overall = Math.min(99, Math.round(((index + percent / 100) / total) * 100));
            await ctx.repo.updateJobProgress(data.jobId, data.videoId, data.version, overall);
          },
        });

        for (const seg of res.segments) {
          await staging.putObject(`${rendition.name}/${seg.filename}`, seg.encryptedBytes, {
            contentType: "video/mp2t",
            cacheControl: IMMUTABLE_CACHE_CONTROL,
          });
        }

        await staging.putObject(`${rendition.name}/index.m3u8`, res.playlistTemplate, {
          contentType: "application/vnd.apple.mpegurl",
        });

        results.push(res);
      }

      const masterPlaylist = buildMasterPlaylist(results);
      await staging.putObject("master.m3u8", masterPlaylist, {
        contentType: "application/vnd.apple.mpegurl",
      });

      return results;
    });

    if (data.markVideoReady) {
      await ctx.repo.markVideoReady({
        videoId: data.videoId,
        version: data.version,
        mediaPrefix: targetPrefix,
        renditions: packaged.map((r) => ({
          name: r.name,
          width: r.width,
          height: r.height,
          bandwidth: r.bandwidth,
          averageBandwidth: r.averageBandwidth,
          codecs: r.codecs,
          segments: r.segments.length,
        })),
      });
    }

    return {
      mediaPrefix: targetPrefix,
      renditions: packaged.map((r) => ({ name: r.name, segments: r.segments.length })),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
