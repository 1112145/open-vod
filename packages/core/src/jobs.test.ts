import { describe, expect, it } from "vitest";
import { uuidv7 } from "./id.js";
import {
  JOB_PRIORITIES,
  PROCESSING_SCHEMA_SQL,
  WORKER_QUEUES,
  deriveExpireInSeconds,
  getQueueConfig,
  mediaTargetPrefix,
  stagingAttemptPrefix,
  stagingBasePrefix,
} from "./jobs.js";
import { PackageJobDataSchema, TranscodeJobDataSchema } from "./schemas.js";

describe("job queue configuration and helpers", () => {
  it("configures processing queues with 2 retries (3 attempts), backoff, deadLetter, and exclusive policy", () => {
    const transcode = getQueueConfig("transcode");
    expect(transcode.deadLetter).toBe("transcode.dlq");
    expect(transcode.retryLimit).toBe(2);
    expect(transcode.retryDelay).toBe(30);
    expect(transcode.retryBackoff).toBe(true);
    expect(transcode.retryDelayMax).toBe(600);
    expect(transcode.policy).toBe("exclusive");
    expect(transcode.warningQueueSize).toBe(50);

    for (const queueName of ["fetch", "probe", "transcode", "package", "image", "sprite"] as const) {
      const cfg = getQueueConfig(queueName);
      expect(cfg.retryLimit).toBe(2);
      expect(cfg.retryBackoff).toBe(true);
      expect(cfg.policy).toBe("exclusive");
      expect(cfg.deadLetter).toBe(`${queueName}.dlq`);
    }

    const webhook = getQueueConfig("webhook");
    expect(webhook.retryLimit).toBe(100);
    expect(webhook.retryDelayMax).toBe(3600);
    expect(WORKER_QUEUES).toHaveLength(8);
  });

  it("prioritizes interactive uploads above bulk imports and reprocessing", () => {
    expect(JOB_PRIORITIES.interactive).toBeGreaterThan(JOB_PRIORITIES.normal);
    expect(JOB_PRIORITIES.normal).toBeGreaterThan(JOB_PRIORITIES.bulk);
    expect(JOB_PRIORITIES.normal).toBeGreaterThan(JOB_PRIORITIES.reprocess);
  });

  it("derives job expiration from video duration within bounds", () => {
    expect(deriveExpireInSeconds(undefined)).toBe(900);
    expect(deriveExpireInSeconds(0)).toBe(900);
    expect(deriveExpireInSeconds(10)).toBe(340);
    expect(deriveExpireInSeconds(3600)).toBe(14_700);
    expect(deriveExpireInSeconds(1_000_000)).toBe(1_209_600);
  });

  it("formats deterministic staging and final prefixes", () => {
    expect(stagingBasePrefix("package", "vid-1", 2)).toBe("_tmp/package/vid-1/v2/");
    expect(stagingAttemptPrefix("package", "vid-1", 2, "att-1")).toBe(
      "_tmp/package/vid-1/v2/att-1/",
    );
    expect(mediaTargetPrefix("vid-1", 2)).toBe("videos/vid-1/v2/");
  });

  it("generates valid UUIDv7 values that sort lexicographically by time", async () => {
    const id1 = uuidv7();
    await new Promise((r) => setTimeout(r, 2));
    const id2 = uuidv7();
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(id1).toMatch(uuidRe);
    expect(id2).toMatch(uuidRe);
    expect(id1 < id2).toBe(true);
  });

  it("validates job payload schemas with Zod", () => {
    const parsedTranscode = TranscodeJobDataSchema.parse({
      jobId: uuidv7(),
      videoId: uuidv7(),
      sourceKey: "sources/v1/original.mp4",
    });
    expect(parsedTranscode.version).toBe(1);
    expect(parsedTranscode.chainPackage).toBe(true);

    const parsedPackage = PackageJobDataSchema.parse({
      jobId: uuidv7(),
      videoId: uuidv7(),
      renditions: [
        {
          name: "360p",
          key: "renditions/v1/360p.mp4",
          width: 640,
          height: 360,
          frameRate: 30,
        },
      ],
    });
    expect(parsedPackage.keyRotationSegments).toBeUndefined();
    expect(parsedPackage.markVideoReady).toBe(true);
    expect(PROCESSING_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS jobs");
  });
});
