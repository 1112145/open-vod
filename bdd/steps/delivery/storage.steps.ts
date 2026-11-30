import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  checkPrivateBucketNotPublic,
  createStorageDriver,
  parseEnv,
  runStorageContractTests,
} from "@open-vod/core";
import type { OpenVodWorld } from "../world.js";

const DEFAULT_DEV_ACCESS_KEY = "GK000000000000000000000001";
const DEFAULT_DEV_SECRET_KEY =
  "0000000000000000000000000000000000000000000000000000000000000000";

interface ProviderResolution {
  env: Record<string, string | undefined>;
  forcePathStyle: boolean;
}

function resolveExternalProviderEnv(
  prefix: "R2" | "AWS",
  defaultRegion: string,
): ProviderResolution | null {
  const endpoint = process.env[`S3_CONTRACT_${prefix}_ENDPOINT`];
  const accessKeyId = process.env[`S3_CONTRACT_${prefix}_ACCESS_KEY_ID`];
  const secretAccessKey = process.env[`S3_CONTRACT_${prefix}_SECRET_ACCESS_KEY`];
  const privateBucket = process.env[`S3_CONTRACT_${prefix}_BUCKET_PRIVATE`];
  const mediaBucket = process.env[`S3_CONTRACT_${prefix}_BUCKET_MEDIA`];
  const region = process.env[`S3_CONTRACT_${prefix}_REGION`] ?? defaultRegion;
  const forcePathStyle =
    process.env[`S3_CONTRACT_${prefix}_FORCE_PATH_STYLE`] === "true";

  if (
    !endpoint ||
    !accessKeyId ||
    !secretAccessKey ||
    !privateBucket ||
    !mediaBucket
  ) {
    return null;
  }

  return {
    forcePathStyle,
    env: {
      S3_ENDPOINT: endpoint,
      S3_REGION: region,
      S3_ACCESS_KEY_ID: accessKeyId,
      S3_SECRET_ACCESS_KEY: secretAccessKey,
      S3_BUCKET_PRIVATE: privateBucket,
      S3_BUCKET_MEDIA: mediaBucket,
      S3_FORCE_PATH_STYLE: forcePathStyle ? "true" : "false",
    },
  };
}

function resolveProviderConfig(
  provider: string,
  world: OpenVodWorld,
): ProviderResolution | "skipped" {
  switch (provider) {
    case "Garage":
      return {
        forcePathStyle: true,
        env: {
          S3_ENDPOINT:
            process.env.S3_CONTRACT_GARAGE_ENDPOINT ?? world.s3Endpoint,
          S3_REGION: process.env.S3_CONTRACT_GARAGE_REGION ?? "garage",
          S3_ACCESS_KEY_ID:
            process.env.S3_CONTRACT_GARAGE_ACCESS_KEY_ID ??
            DEFAULT_DEV_ACCESS_KEY,
          S3_SECRET_ACCESS_KEY:
            process.env.S3_CONTRACT_GARAGE_SECRET_ACCESS_KEY ??
            DEFAULT_DEV_SECRET_KEY,
          S3_BUCKET_PRIVATE:
            process.env.S3_CONTRACT_GARAGE_BUCKET_PRIVATE ?? "open-vod-private",
          S3_BUCKET_MEDIA:
            process.env.S3_CONTRACT_GARAGE_BUCKET_MEDIA ?? "open-vod-media",
          S3_FORCE_PATH_STYLE: "true",
        },
      };
    case "SeaweedFS":
      return {
        forcePathStyle: true,
        env: {
          S3_ENDPOINT:
            process.env.S3_CONTRACT_SEAWEEDFS_ENDPOINT ??
            world.seaweedfsS3Endpoint,
          S3_REGION: process.env.S3_CONTRACT_SEAWEEDFS_REGION ?? "us-east-1",
          S3_ACCESS_KEY_ID:
            process.env.S3_CONTRACT_SEAWEEDFS_ACCESS_KEY_ID ??
            DEFAULT_DEV_ACCESS_KEY,
          S3_SECRET_ACCESS_KEY:
            process.env.S3_CONTRACT_SEAWEEDFS_SECRET_ACCESS_KEY ??
            DEFAULT_DEV_SECRET_KEY,
          S3_BUCKET_PRIVATE:
            process.env.S3_CONTRACT_SEAWEEDFS_BUCKET_PRIVATE ??
            "open-vod-private",
          S3_BUCKET_MEDIA:
            process.env.S3_CONTRACT_SEAWEEDFS_BUCKET_MEDIA ?? "open-vod-media",
          S3_FORCE_PATH_STYLE: "true",
        },
      };
    case "Cloudflare R2": {
      const resolved = resolveExternalProviderEnv("R2", "auto");
      if (!resolved) {
        if (process.env.S3_CONTRACT_REQUIRE_ALL === "true") {
          throw new Error(
            "Missing S3_CONTRACT_R2_* environment variables required when S3_CONTRACT_REQUIRE_ALL=true",
          );
        }
        return "skipped";
      }
      return resolved;
    }
    case "AWS S3": {
      const resolved = resolveExternalProviderEnv("AWS", "us-east-1");
      if (!resolved) {
        if (process.env.S3_CONTRACT_REQUIRE_ALL === "true") {
          throw new Error(
            "Missing S3_CONTRACT_AWS_* environment variables required when S3_CONTRACT_REQUIRE_ALL=true",
          );
        }
        return "skipped";
      }
      return resolved;
    }
    default:
      throw new Error(`Unsupported storage contract provider: "${provider}"`);
  }
}

Given("STORAGE_DRIVER is {string}", function (this: OpenVodWorld, driver: string) {
  this.apiEnvOverrides.STORAGE_DRIVER = driver;
});

Given(
  /^S3_ENDPOINT points to (Cloudflare R2|AWS S3|Garage|SeaweedFS)$/,
  function (this: OpenVodWorld, provider: string) {
  this.storageContractProvider = provider.trim();
  const resolved = resolveProviderConfig(this.storageContractProvider, this);
  if (resolved === "skipped") {
    return "skipped";
  }
  this.apiEnvOverrides = { ...this.apiEnvOverrides, ...resolved.env };
  this.storageContractForcePathStyle = resolved.forcePathStyle;
  return undefined;
});

When(
  "the storage contract tests run",
  { timeout: 60_000 },
  async function (this: OpenVodWorld) {
    const parsed = parseEnv(this.buildApiEnv(this.apiEnvOverrides));
    const driver = createStorageDriver(parsed);
    try {
      this.storageContractResult = (await runStorageContractTests(
        driver,
        this.storageContractForcePathStyle !== undefined
          ? { expectForcePathStyle: this.storageContractForcePathStyle }
          : {},
      )) as unknown as Record<string, unknown>;
    } finally {
      driver.destroy();
    }
  },
);

Then(
  "multipart upload, presigned part URLs, listing parts, put, get, presigned get and prefix deletion all pass",
  function (this: OpenVodWorld) {
    const result = this.storageContractResult;
    assert.ok(result, "Expected storage contract test result to be recorded");
    for (const key of [
      "multipartUpload",
      "presignedPartUrls",
      "listingParts",
      "abortMultipartUpload",
      "put",
      "get",
      "rangeGet",
      "presignedGet",
      "prefixDeletion",
    ]) {
      assert.equal(result[key], true, `Expected storage contract "${key}" to pass`);
    }
  },
);

Given(
  "S3_FORCE_PATH_STYLE is {string}",
  function (this: OpenVodWorld, value: string) {
    this.apiEnvOverrides.S3_FORCE_PATH_STYLE = value;
  },
);

When("the API presigns a part URL", async function (this: OpenVodWorld) {
  const parsed = parseEnv(this.buildApiEnv(this.apiEnvOverrides));
  const driver = createStorageDriver(parsed);
  const key = `bdd-path-style/${randomUUID()}/original`;
  let uploadId: string | undefined;

  try {
    const upload = await driver.createMultipartUpload("private", key, {
      contentType: "video/mp4",
    });
    uploadId = upload.uploadId;
    this.presignedPartUrl = await driver.presignPartUpload(
      "private",
      key,
      upload.uploadId,
      1,
    );
    this.presignedBucketName = driver.resolveBucket("private");
  } finally {
    if (uploadId) {
      await driver.abortMultipartUpload("private", key, uploadId).catch(() => {});
    }
    driver.destroy();
  }
});

Then(
  "the bucket name is in the URL path, not in the host name",
  function (this: OpenVodWorld) {
    assert.ok(this.presignedPartUrl, "Expected presigned part URL to exist");
    assert.ok(this.presignedBucketName, "Expected bucket name to exist");
    const parsed = new URL(this.presignedPartUrl);
    assert.ok(
      parsed.pathname.startsWith(`/${this.presignedBucketName}/`),
      `Expected path to start with "/${this.presignedBucketName}/", got "${parsed.pathname}"`,
    );
    assert.ok(
      !parsed.hostname.includes(this.presignedBucketName),
      `Expected hostname "${parsed.hostname}" not to contain "${this.presignedBucketName}"`,
    );
  },
);

When(
  "anyone requests a source file from the private bucket without a signature",
  async function (this: OpenVodWorld) {
    const parsed = parseEnv(this.buildApiEnv(this.apiEnvOverrides));
    const driver = createStorageDriver(parsed);
    try {
      const s3Check = await checkPrivateBucketNotPublic(
        driver,
        parsed.S3_ENDPOINT,
        parsed.S3_FORCE_PATH_STYLE,
      );
      let webDenied = true;
      let webStatus: number | undefined;
      if (parsed.S3_REGION === "garage") {
        const webRes = await fetch(
          `${this.garageWebUrl}/private-check/source.bin`,
          {
            headers: { Host: `${parsed.S3_BUCKET_PRIVATE}.web.garage.localhost` },
          },
        );
        webDenied = !webRes.ok;
        webStatus = webRes.status;
      }
      this.privateAccessCheck = {
        status: s3Check.status,
        denied: s3Check.denied && webDenied,
        ...(webStatus !== undefined ? { webStatus } : {}),
      };
    } finally {
      driver.destroy();
    }
  },
);

Then("the request is denied", function (this: OpenVodWorld) {
  assert.ok(
    this.privateAccessCheck,
    "Expected private bucket access check result",
  );
  assert.equal(
    this.privateAccessCheck.denied,
    true,
    `Expected private bucket unauthenticated request to be denied, got S3 status ${this.privateAccessCheck.status} and web status ${this.privateAccessCheck.webStatus}`,
  );
});

Given(
  /^([A-Z0-9_]+) is not set$/,
  function (this: OpenVodWorld, variableName: string) {
    this.apiEnvOverrides[variableName] = undefined;
  },
);

Then(
  "it exits with a message naming {string}",
  function (this: OpenVodWorld, expectedVar: string) {
    assert.ok(this.apiStartResult, "Expected API startup result to be captured");
    assert.equal(this.apiStartResult.exited, true, "Expected API process to exit");
    assert.notEqual(
      this.apiStartResult.exitCode,
      0,
      `Expected non-zero exit code, got ${this.apiStartResult.exitCode}`,
    );
    const combinedOutput = `${this.apiStartResult.stderr}\n${this.apiStartResult.stdout}`;
    assert.ok(
      combinedOutput.includes(expectedVar),
      `Expected startup failure output to mention "${expectedVar}", got:\n${combinedOutput}`,
    );
  },
);
