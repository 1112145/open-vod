import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  type CopyObjectParams,
  type ObjectStore,
  type PutObjectParams,
  StagedOutputSession,
  type UploadFileParams,
  runWithStagingPrefix,
} from "./storage.js";

interface StoredObject {
  bytes: Buffer;
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

class InMemoryObjectStore implements ObjectStore {
  readonly buckets = new Map<string, Map<string, StoredObject>>();

  private getBucket(bucket: string): Map<string, StoredObject> {
    let map = this.buckets.get(bucket);
    if (!map) {
      map = new Map<string, StoredObject>();
      this.buckets.set(bucket, map);
    }
    return map;
  }

  async putObject(params: PutObjectParams): Promise<void> {
    const bytes =
      typeof params.body === "string"
        ? Buffer.from(params.body, "utf8")
        : Buffer.from(params.body);
    this.getBucket(params.bucket).set(params.key, {
      bytes,
      contentType: params.contentType,
      cacheControl: params.cacheControl,
    });
  }

  async uploadFile(params: UploadFileParams): Promise<void> {
    const bytes = await readFile(params.filePath);
    this.getBucket(params.bucket).set(params.key, {
      bytes,
      contentType: params.contentType,
      cacheControl: params.cacheControl,
    });
  }

  async downloadFile(params: { bucket: string; key: string; filePath: string }): Promise<void> {
    const obj = this.getBucket(params.bucket).get(params.key);
    if (!obj) throw new Error(`NoSuchKey: ${params.bucket}/${params.key}`);
    await writeFile(params.filePath, obj.bytes);
  }

  async getObjectBytes(params: { bucket: string; key: string }): Promise<Uint8Array> {
    const obj = this.getBucket(params.bucket).get(params.key);
    if (!obj) throw new Error(`NoSuchKey: ${params.bucket}/${params.key}`);
    return obj.bytes;
  }

  async listKeys(params: { bucket: string; prefix: string }): Promise<string[]> {
    return [...this.getBucket(params.bucket).keys()]
      .filter((key) => key.startsWith(params.prefix))
      .sort();
  }

  async copyObject(params: CopyObjectParams): Promise<void> {
    const src = this.getBucket(params.sourceBucket).get(params.sourceKey);
    if (!src) throw new Error(`NoSuchKey: ${params.sourceBucket}/${params.sourceKey}`);
    this.getBucket(params.destinationBucket).set(params.destinationKey, {
      bytes: Buffer.from(src.bytes),
      contentType: params.contentType ?? src.contentType,
      cacheControl: params.cacheControl ?? src.cacheControl,
    });
  }

  async deleteKeys(params: { bucket: string; keys: string[] }): Promise<void> {
    const bucket = this.getBucket(params.bucket);
    for (const key of params.keys) {
      bucket.delete(key);
    }
  }

  async deletePrefix(params: { bucket: string; prefix: string }): Promise<number> {
    const keys = await this.listKeys(params);
    await this.deleteKeys({ bucket: params.bucket, keys });
    return keys.length;
  }
}

describe("StagedOutputSession & runWithStagingPrefix", () => {
  it("writes to a temporary prefix and commits cleanly to the target prefix", async () => {
    const store = new InMemoryObjectStore();
    const session = new StagedOutputSession(
      store,
      "open-vod-media",
      "_tmp/package/vid-1/v1/",
      "attempt-1",
      "videos/vid-1/v1/",
    );

    const { committedKeys } = await runWithStagingPrefix(session, async (staging) => {
      await staging.putObject("360p/seg_00000.ts", "seg0", {
        contentType: "video/mp2t",
        cacheControl: "public, max-age=31536000, immutable",
      });
      await staging.putObject("master.m3u8", "#EXTM3U\n", {
        contentType: "application/vnd.apple.mpegurl",
      });

      // Before commit, nothing exists at the final prefix.
      expect(await store.listKeys({ bucket: "open-vod-media", prefix: "videos/" })).toEqual([]);
      expect(await store.listKeys({ bucket: "open-vod-media", prefix: "_tmp/" })).toEqual([
        "_tmp/package/vid-1/v1/attempt-1/360p/seg_00000.ts",
        "_tmp/package/vid-1/v1/attempt-1/master.m3u8",
      ]);
    });

    expect(committedKeys).toEqual([
      "videos/vid-1/v1/360p/seg_00000.ts",
      "videos/vid-1/v1/master.m3u8",
    ]);
    expect(await store.listKeys({ bucket: "open-vod-media", prefix: "" })).toEqual([
      "videos/vid-1/v1/360p/seg_00000.ts",
      "videos/vid-1/v1/master.m3u8",
    ]);
    const seg = store.buckets.get("open-vod-media")?.get("videos/vid-1/v1/360p/seg_00000.ts");
    expect(seg?.cacheControl).toBe("public, max-age=31536000, immutable");
    expect(seg?.contentType).toBe("video/mp2t");
  });

  it("leaves no partial output when a job crashes and cleans orphaned staging on re-run", async () => {
    const store = new InMemoryObjectStore();

    // Simulate a hard crash during attempt 1 (e.g. SIGKILL before abortAttempt runs),
    // plus an orphaned stale object at the target prefix from an interrupted commit.
    await store.putObject({
      bucket: "open-vod-media",
      key: "_tmp/package/vid-1/v1/crashed-attempt/360p/seg_00000.ts",
      body: "partial-crashed-bytes",
    });
    await store.putObject({
      bucket: "open-vod-media",
      key: "videos/vid-1/v1/stale-from-crashed-commit.ts",
      body: "stale",
    });

    // Attempt 2 throws mid-way; target stays untouched and attempt 2's temp objects are cleaned.
    const failingAttempt = new StagedOutputSession(
      store,
      "open-vod-media",
      "_tmp/package/vid-1/v1/",
      "attempt-2",
      "videos/vid-1/v1/",
    );
    await expect(
      runWithStagingPrefix(failingAttempt, async (staging) => {
        await staging.putObject("360p/seg_00000.ts", "attempt-2-seg0");
        throw new Error("simulated mid-package crash");
      }),
    ).rejects.toThrow("simulated mid-package crash");

    expect(
      await store.listKeys({ bucket: "open-vod-media", prefix: "_tmp/package/vid-1/v1/attempt-2/" }),
    ).toEqual([]);

    // Attempt 3 succeeds with a clean 480p output and sweeps everything else.
    const successfulAttempt = new StagedOutputSession(
      store,
      "open-vod-media",
      "_tmp/package/vid-1/v1/",
      "attempt-3",
      "videos/vid-1/v1/",
    );
    await runWithStagingPrefix(successfulAttempt, async (staging) => {
      await staging.putObject("480p/seg_00000.ts", "clean-run-seg0", {
        contentType: "video/mp2t",
        cacheControl: "public, max-age=31536000, immutable",
      });
      await staging.putObject("master.m3u8", "#EXTM3U\n480p/index.m3u8\n", {
        contentType: "application/vnd.apple.mpegurl",
      });
    });

    expect(await store.listKeys({ bucket: "open-vod-media", prefix: "" })).toEqual([
      "videos/vid-1/v1/480p/seg_00000.ts",
      "videos/vid-1/v1/master.m3u8",
    ]);
    expect(
      Buffer.from(
        await store.getObjectBytes({
          bucket: "open-vod-media",
          key: "videos/vid-1/v1/480p/seg_00000.ts",
        }),
      ).toString("utf8"),
    ).toBe("clean-run-seg0");
  });
});
