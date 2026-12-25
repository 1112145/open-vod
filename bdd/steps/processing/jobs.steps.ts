import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { Given, Then, When } from "@cucumber/cucumber";
import { JOB_PRIORITIES, uuidv7 } from "@open-vod/core";
import type { OpenVodWorld } from "../world.js";

const bddDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sampleMp4Path = resolve(bddDir, "fixtures/sample.mp4");

async function listS3Keys(s3: S3Client, bucket: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
      }),
    );
    for (const item of res.Contents ?? []) {
      if (item.Key) keys.push(item.Key);
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken !== undefined);
  return keys.sort();
}

async function createVideoRecord(
  world: OpenVodWorld,
  videoId: string,
  title: string,
  status = "uploaded",
): Promise<void> {
  const pool = world.getPool();
  const { row: library } = await world.requireLibrary();
  await pool.query(
    `INSERT INTO videos (id, library_id, title, status, latest_version_number)
     VALUES ($1, $2, $3, $4, 1)`,
    [videoId, library.id, title, status],
  );
  await pool.query(
    `INSERT INTO video_versions (id, library_id, video_id, version, status, source_key)
     VALUES ($1, $2, $3, 1, 'uploaded', $4)`,
    [uuidv7(), library.id, videoId, `sources/${videoId}/original.mp4`],
  );
}

async function pollUntil<T>(
  check: () => Promise<T | null>,
  timeoutMs: number,
  description: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== null) return result;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
}

Given("a transcode job that fails every time", async function (this: OpenVodWorld) {
  await this.waitForProcessingReady();

  const videoId = uuidv7();
  const jobId = uuidv7();
  const sourceKey = `sources/${videoId}/original.mp4`;

  await createVideoRecord(this, videoId, "failing-transcode");
  await this.getPool().query(
    `INSERT INTO jobs (id, video_id, version, queue, status, max_attempts, priority)
     VALUES ($1, $2, 1, 'transcode', 'queued', 3, $3)`,
    [jobId, videoId, JOB_PRIORITIES.normal],
  );

  // Upload corrupt source bytes so FFmpeg reliably fails with a retryable exit code.
  await this.getS3().send(
    new PutObjectCommand({
      Bucket: this.s3BucketPrivate,
      Key: sourceKey,
      Body: Buffer.from("not-a-valid-video-stream"),
      ContentType: "video/mp4",
    }),
  );

  this.currentVideoId = videoId;
  this.currentJobId = jobId;
});

When("the job runs", { timeout: 60_000 }, async function (this: OpenVodWorld) {
  assert.ok(this.currentVideoId && this.currentJobId, "Expected current video and job IDs");
  const videoId = this.currentVideoId;
  const jobId = this.currentJobId;
  const boss = await this.getBoss();

  // Pass metadata so transcode skips ffprobe and runs FFmpeg directly (failing retryably),
  // using a 2s base retryDelay with exponential backoff to finish all 3 attempts within test timeout.
  const pgBossJobId = await boss.send(
    "transcode",
    {
      jobId,
      videoId,
      version: 1,
      sourceKey: `sources/${videoId}/original.mp4`,
      width: 640,
      height: 360,
      fps: 30,
      durationSeconds: 2,
      hasAudio: false,
      chainPackage: false,
    },
    {
      singletonKey: videoId,
      retryLimit: 2,
      retryDelay: 2,
      retryBackoff: true,
      retryDelayMax: 600,
      deadLetter: "transcode.dlq",
      expireInSeconds: 60,
    },
  );

  await this.getPool().query("UPDATE jobs SET pg_boss_job_id = $2 WHERE id = $1", [
    jobId,
    pgBossJobId,
  ]);

  await pollUntil(
    async () => {
      const res = await this.getPool().query<{ v_status: string; j_status: string }>(
        `SELECT v.status AS v_status, j.status AS j_status
         FROM videos v JOIN jobs j ON j.video_id = v.id
         WHERE v.id = $1 AND j.id = $2`,
        [videoId, jobId],
      );
      const row = res.rows[0];
      if (row && (row.v_status === "failed" || row.v_status === "ready") && row.j_status === "failed") {
        return row;
      }
      return null;
    },
    45_000,
    "failing transcode job to exhaust retries and dead-letter",
  );
});

Then("it is attempted 3 times with an increasing delay", async function (this: OpenVodWorld) {
  assert.ok(this.currentJobId, "Expected currentJobId");
  const res = await this.getPool().query<{
    attempt_number: number;
    status: string;
    scheduled_delay_seconds: number | null;
    started_at: Date;
    finished_at: Date | null;
  }>(
    `SELECT attempt_number, status, scheduled_delay_seconds, started_at, finished_at
     FROM job_attempts
     WHERE job_id = $1
     ORDER BY attempt_number ASC`,
    [this.currentJobId],
  );

  assert.equal(res.rows.length, 3, `Expected 3 attempts, got ${res.rows.length}`);
  assert.deepEqual(
    res.rows.map((r) => r.attempt_number),
    [1, 2, 3],
  );
  for (const row of res.rows) {
    assert.equal(row.status, "failed");
    assert.ok(row.finished_at, "Expected attempt finished_at timestamp");
  }

  const delay1 = res.rows[0]!.scheduled_delay_seconds;
  const delay2 = res.rows[1]!.scheduled_delay_seconds;
  assert.ok(delay1 !== null && delay1 > 0, `Expected positive first retry delay, got ${delay1}`);
  assert.ok(delay2 !== null && delay2 > delay1, `Expected second retry delay (${delay2}s) > first (${delay1}s)`);

  // Verify real worker wait progression between attempts as well.
  assert.ok(res.rows[1]!.started_at.getTime() >= res.rows[0]!.finished_at!.getTime());
  assert.ok(res.rows[2]!.started_at.getTime() >= res.rows[1]!.finished_at!.getTime());
});

Then(
  "the video status is {string} after the third attempt",
  async function (this: OpenVodWorld, expectedStatus: string) {
    assert.ok(this.currentVideoId && this.currentJobId);
    const res = await this.getPool().query<{
      v_status: string;
      error_code: string | null;
      attempts: number;
      j_status: string;
    }>(
      `SELECT v.status AS v_status, v.error_code, j.attempts, j.status AS j_status
       FROM videos v JOIN jobs j ON j.video_id = v.id
       WHERE v.id = $1 AND j.id = $2`,
      [this.currentVideoId, this.currentJobId],
    );
    const row = res.rows[0];
    assert.ok(row, "Expected video and job row");
    assert.equal(row.attempts, 3);
    assert.equal(row.j_status, "failed");
    assert.equal(row.v_status, expectedStatus);
    assert.ok(row.error_code, "Expected error_code on failed video");
  },
);

Given("a package job that crashes half way", { timeout: 60_000 }, async function (this: OpenVodWorld) {
  await this.waitForProcessingReady();

  const videoId = uuidv7();
  const crashedJobId = uuidv7();
  const rendition360Key = `renditions/${videoId}/v1/360p.mp4`;
  const missing480Key = `renditions/${videoId}/v1/480p.mp4`;
  const sampleBytes = await readFile(sampleMp4Path);

  await createVideoRecord(this, videoId, "crash-recovery-package");
  await this.getS3().send(
    new PutObjectCommand({
      Bucket: this.s3BucketPrivate,
      Key: rendition360Key,
      Body: sampleBytes,
      ContentType: "video/mp4",
    }),
  );

  // Also plant an orphaned temp object simulating an earlier SIGKILL mid-package crash.
  await this.getS3().send(
    new PutObjectCommand({
      Bucket: this.s3BucketMedia,
      Key: `_tmp/package/${videoId}/v1/crashed-orphan/360p/seg_00000.ts`,
      Body: Buffer.from("orphaned-partial-bytes"),
      ContentType: "video/mp2t",
    }),
  );

  await this.getPool().query(
    `INSERT INTO jobs (id, video_id, version, queue, status, max_attempts, priority)
     VALUES ($1, $2, 1, 'package', 'queued', 1, $3)`,
    [crashedJobId, videoId, JOB_PRIORITIES.normal],
  );

  const boss = await this.getBoss();
  const pgBossJobId = await boss.send(
    "package",
    {
      jobId: crashedJobId,
      videoId,
      version: 1,
      renditions: [
        { name: "360p", key: rendition360Key, width: 320, height: 180, frameRate: 30, hasAudio: true },
        // Missing from S3, so the job packages 360p and then crashes.
        { name: "480p", key: missing480Key, width: 854, height: 480, frameRate: 30, hasAudio: true },
      ],
      durationSeconds: 2,
      markVideoReady: true,
    },
    {
      singletonKey: videoId,
      retryLimit: 0,
      deadLetter: "package.dlq",
      expireInSeconds: 60,
    },
  );
  await this.getPool().query("UPDATE jobs SET pg_boss_job_id = $2 WHERE id = $1", [
    crashedJobId,
    pgBossJobId,
  ]);

  await pollUntil(
    async () => {
      const res = await this.getPool().query<{ status: string }>(
        "SELECT status FROM jobs WHERE id = $1",
        [crashedJobId],
      );
      return res.rows[0]?.status === "failed" ? res.rows[0] : null;
    },
    30_000,
    "crashed package job to fail half way",
  );

  // The rendition that was finished can be played already. Nothing of the other one is there.
  const committedAfterCrash = await listS3Keys(
    this.getS3(),
    this.s3BucketMedia,
    `videos/${videoId}/`,
  );
  assert.ok(committedAfterCrash.length > 0);
  for (const key of committedAfterCrash) assert.ok(key.startsWith(`videos/${videoId}/v1/360p/`), key);

  this.currentVideoId = videoId;
  this.currentJobId = crashedJobId;
});

When("the job is run again", { timeout: 60_000 }, async function (this: OpenVodWorld) {
  assert.ok(this.currentVideoId, "Expected currentVideoId");
  const videoId = this.currentVideoId;
  const rerunJobId = uuidv7();
  const rendition480Key = `renditions/${videoId}/v1/480p.mp4`;
  const sampleBytes = await readFile(sampleMp4Path);

  await this.getS3().send(
    new PutObjectCommand({
      Bucket: this.s3BucketPrivate,
      Key: rendition480Key,
      Body: sampleBytes,
      ContentType: "video/mp4",
    }),
  );

  await this.getPool().query(
    `INSERT INTO jobs (id, video_id, version, queue, status, max_attempts, priority)
     VALUES ($1, $2, 1, 'package', 'queued', 3, $3)`,
    [rerunJobId, videoId, JOB_PRIORITIES.normal],
  );

  const boss = await this.getBoss();
  const pgBossJobId = await boss.send(
    "package",
    {
      jobId: rerunJobId,
      videoId,
      version: 1,
      renditions: [
        { name: "360p", key: `renditions/${videoId}/v1/360p.mp4`, width: 320, height: 180, frameRate: 30, hasAudio: true },
        { name: "480p", key: rendition480Key, width: 854, height: 480, frameRate: 30, hasAudio: true },
      ],
      durationSeconds: 2,
      markVideoReady: true,
    },
    {
      singletonKey: videoId,
      retryLimit: 2,
      retryDelay: 2,
      retryBackoff: true,
      retryDelayMax: 600,
      deadLetter: "package.dlq",
      expireInSeconds: 60,
    },
  );
  await this.getPool().query("UPDATE jobs SET pg_boss_job_id = $2 WHERE id = $1", [
    rerunJobId,
    pgBossJobId,
  ]);

  await pollUntil(
    async () => {
      const res = await this.getPool().query<{ status: string; progress: number }>(
        "SELECT status, progress FROM jobs WHERE id = $1",
        [rerunJobId],
      );
      return res.rows[0]?.status === "completed" ? res.rows[0] : null;
    },
    30_000,
    "re-run package job to complete",
  );

  this.currentJobId = rerunJobId;
});

Then(
  "the media bucket only holds the output of the successful run",
  async function (this: OpenVodWorld) {
    assert.ok(this.currentVideoId && this.currentJobId);
    const videoId = this.currentVideoId;

    const committedKeys = await listS3Keys(this.getS3(), this.s3BucketMedia, `videos/${videoId}/`);
    const leftoverTempKeys = await listS3Keys(
      this.getS3(),
      this.s3BucketMedia,
      `_tmp/package/${videoId}/`,
    );

    assert.deepEqual(leftoverTempKeys, [], "Expected all temporary staging keys to be cleaned");
    assert.ok(committedKeys.length >= 3, "Expected master.m3u8, rendition playlist, and segments");
    assert.ok(committedKeys.includes(`videos/${videoId}/v1/master.m3u8`));
    const expected: string[] = [`videos/${videoId}/v1/master.m3u8`];
    const { renditions } = (
      await this.getPool().query<{ renditions: { name: string; segments: number }[] }>(
        "SELECT renditions FROM video_versions WHERE video_id = $1",
        [videoId],
      )
    ).rows[0]!;
    assert.deepEqual(renditions.map(({ name }) => name), ["360p", "480p"]);
    for (const { name, segments } of renditions) {
      const ownKeys = committedKeys.filter((key) => key.startsWith(`videos/${videoId}/v1/${name}/`));
      assert.equal(ownKeys.length, segments + 1);
      expected.push(...ownKeys);
    }
    assert.deepEqual(committedKeys, expected.sort());
  },
);

Given("3 workers are running", { timeout: 60_000 }, async function (this: OpenVodWorld) {
  await this.waitForProcessingReady();
  await this.runCompose(["up", "-d", "--scale", "worker=3", "--no-recreate", "worker"]);
  this.scaledWorkers = true;

  await pollUntil(
    async () => {
      const res = await this.getPool().query<{ count: string }>(
        "SELECT COUNT(*) AS count FROM pgboss.instance WHERE stopped_on IS NULL",
      );
      return Number(res.rows[0]?.count ?? 0) >= 3 ? true : null;
    },
    30_000,
    "3 live pg-boss worker instances to register",
  );
});

When("9 videos are uploaded", { timeout: 90_000 }, async function (this: OpenVodWorld) {
  const sampleBytes = await readFile(sampleMp4Path);
  const boss = await this.getBoss();

  this.batchVideoIds = [];
  this.batchJobIds = [];
  await this.requireLibrary();

  await Promise.all(
    Array.from({ length: 9 }, async (_, idx) => {
      const videoId = uuidv7();
      const jobId = uuidv7();
      const sourceKey = `sources/${videoId}/original.mp4`;

      this.batchVideoIds.push(videoId);
      this.batchJobIds.push(jobId);

      await this.getS3().send(
        new PutObjectCommand({
          Bucket: this.s3BucketPrivate,
          Key: sourceKey,
          Body: sampleBytes,
          ContentType: "video/mp4",
        }),
      );

      await createVideoRecord(this, videoId, `batch-video-${idx + 1}`);
      await this.getPool().query(
        `INSERT INTO jobs (id, video_id, version, queue, status, max_attempts, priority)
         VALUES ($1, $2, 1, 'transcode', 'queued', 3, $3)`,
        [jobId, videoId, JOB_PRIORITIES.normal],
      );

      const pgBossJobId = await boss.send(
        "transcode",
        {
          jobId,
          videoId,
          version: 1,
          sourceKey,
          chainPackage: true,
        },
        {
          singletonKey: videoId,
          priority: JOB_PRIORITIES.normal,
          retryLimit: 2,
          retryDelay: 2,
          retryBackoff: true,
          retryDelayMax: 600,
          deadLetter: "transcode.dlq",
          expireInSeconds: 120,
        },
      );
      await this.getPool().query("UPDATE jobs SET pg_boss_job_id = $2 WHERE id = $1", [
        jobId,
        pgBossJobId,
      ]);
    }),
  );

  await pollUntil(
    async () => {
      const res = await this.getPool().query<{
        ready_count: string;
        failed_count: string;
        completed_jobs: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM videos WHERE id = ANY($1::uuid[]) AND status = 'ready') AS ready_count,
           (SELECT COUNT(*) FROM videos WHERE id = ANY($1::uuid[]) AND status = 'failed') AS failed_count,
           (SELECT COUNT(*) FROM jobs WHERE video_id = ANY($1::uuid[]) AND status = 'completed') AS completed_jobs`,
        [this.batchVideoIds],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (Number(row.failed_count) > 0) {
        throw new Error(`One or more batch videos failed unexpectedly`);
      }
      return Number(row.ready_count) === 9 && Number(row.completed_jobs) === 36 ? true : null;
    },
    75_000,
    "all 9 uploaded videos to finish",
  );
});

Then("each video is processed exactly once", async function (this: OpenVodWorld) {
  assert.equal(this.batchVideoIds.length, 9);
  const pool = this.getPool();

  const jobsRes = await pool.query<{
    video_id: string;
    queue: string;
    status: string;
    attempts: number;
    progress: number;
  }>(
    `SELECT video_id, queue, status, attempts, progress
     FROM jobs
     WHERE video_id = ANY($1::uuid[])`,
    [this.batchVideoIds],
  );

  const attemptsRes = await pool.query<{
    video_id: string;
    queue: string;
    worker_id: string;
  }>(
    `SELECT j.video_id, j.queue, a.worker_id
     FROM job_attempts a
     JOIN jobs j ON j.id = a.job_id
     WHERE j.video_id = ANY($1::uuid[])`,
    [this.batchVideoIds],
  );

  const workersUsed = new Set(attemptsRes.rows.map((r) => r.worker_id));
  assert.ok(
    workersUsed.size >= 2,
    `Expected multiple workers to share the 9-video queue, saw ${workersUsed.size} worker(s)`,
  );

  for (const videoId of this.batchVideoIds) {
    const transcodeJobs = jobsRes.rows.filter(
      (j) => j.video_id === videoId && j.queue === "transcode",
    );
    const packageJobs = jobsRes.rows.filter(
      (j) => j.video_id === videoId && j.queue === "package",
    );
    assert.equal(transcodeJobs.length, 1, `Expected 1 transcode job for ${videoId}`);
    assert.equal(packageJobs.length, 1, `Expected 1 package job for ${videoId}`);
    assert.equal(transcodeJobs[0]!.status, "completed");
    assert.equal(transcodeJobs[0]!.attempts, 1);
    assert.equal(transcodeJobs[0]!.progress, 100);
    assert.equal(packageJobs[0]!.status, "completed");
    assert.equal(packageJobs[0]!.attempts, 1);
    assert.equal(packageJobs[0]!.progress, 100);
    for (const queue of ["image", "sprite"]) {
      const jobs = jobsRes.rows.filter((j) => j.video_id === videoId && j.queue === queue);
      assert.deepEqual(jobs.map((j) => [j.status, j.attempts]), [["completed", 1]], queue);
    }

    const videoAttempts = attemptsRes.rows.filter((a) => a.video_id === videoId);
    assert.equal(videoAttempts.length, 4, `Expected one attempt per stage of ${videoId}`);

    const mediaKeys = await listS3Keys(this.getS3(), this.s3BucketMedia, `videos/${videoId}/v1/`);
    assert.ok(mediaKeys.includes(`videos/${videoId}/v1/master.m3u8`));
  }
});
