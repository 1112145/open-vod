import assert from "node:assert/strict";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createVerify,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  createCdnClientFromEnv,
  extractPlaylistSegmentUrls,
  KEY_URI_PLACEHOLDER,
  parseEnv,
  renderMediaPlaylist,
} from "@open-vod/core";
import { type PurgeApi, type SigningEdge, startPurgeApi, startSigningEdge } from "../../support/cdn.js";
import { sendToPlayer, useSharedVideo } from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

const SAMPLE_R2_ENDPOINT =
  "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com";
const SAMPLE_VERSION_PREFIX = "videos/vid_01/v1/";
const SAMPLE_MEDIA_PREFIX = `${SAMPLE_VERSION_PREFIX}720p`;
const SIGNING_KEY = "bdd-signing-key-0123456789abcdef";
const cloudFrontKeys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

interface SigningWorld extends OpenVodWorld {
  sessionExpiresAt: Date;
  edge: SigningEdge;
}

function createMpegTsPayload(marker: number): Buffer {
  // Valid 188-byte MPEG-TS packet starting with 0x47 sync byte
  const packet = Buffer.alloc(188, marker);
  packet[0] = 0x47;
  packet[1] = 0x40;
  packet[2] = 0x00;
  packet[3] = 0x10;
  return packet;
}

function encryptSegment(plaintext: Buffer, key: Buffer, iv: Buffer): Buffer {
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

function decryptSegment(ciphertext: Buffer, key: Buffer, iv: Buffer): Buffer {
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function buildSampleTemplate(ivHex: string): string {
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:6",
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXT-X-KEY:METHOD=AES-128,URI="${KEY_URI_PLACEHOLDER}",IV=0x${ivHex}`,
    "#EXTINF:6.000,",
    "seg_00000.ts",
    "#EXTINF:6.000,",
    "seg_00001.ts",
    "#EXT-X-ENDLIST",
    "",
  ].join("\n");
}

Given("CDN_DRIVER is {string}", function (this: OpenVodWorld, driver: string) {
  this.apiEnvOverrides.CDN_DRIVER = driver;
  if (driver === "cloudflare" && !this.apiEnvOverrides.S3_ENDPOINT) {
    this.apiEnvOverrides.S3_ENDPOINT = SAMPLE_R2_ENDPOINT;
  }
  if (driver === "cloudflare" && !this.apiEnvOverrides.CDN_BASE_URL) {
    this.apiEnvOverrides.CDN_BASE_URL = "https://media.example.com";
  }
});

Given("CDN_SIGNING is {string}", function (this: OpenVodWorld, signing: string) {
  Object.assign(this.apiEnvOverrides, {
    CDN_BASE_URL: "https://media.example.com",
    CDN_SIGNING: signing,
    CDN_SIGNING_KEY: signing === "cloudfront" ? cloudFrontKeys.privateKey : SIGNING_KEY,
    CDN_SIGNING_KEY_ID: signing === "cloudfront" ? "K2JCJMDEHXQW5F" : undefined,
  });
});

Given("CDN_BASE_URL is {string}", function (this: OpenVodWorld, baseUrl: string) {
  this.apiEnvOverrides.CDN_BASE_URL = baseUrl;
});

Given(
  "S3_ENDPOINT points to a provider other than Cloudflare R2",
  function (this: OpenVodWorld) {
    this.apiEnvOverrides.S3_ENDPOINT = this.s3Endpoint;
  },
);

When("the API starts", async function (this: OpenVodWorld) {
  await this.startApiProcess(this.apiEnvOverrides);
});

Then(
  "it exits with a message saying Cloudflare's CDN terms only allow video stored on Cloudflare",
  function (this: OpenVodWorld) {
    assert.ok(this.apiStartResult, "Expected API startup result to be captured");
    assert.equal(this.apiStartResult.exited, true, "Expected API process to exit");
    assert.notEqual(
      this.apiStartResult.exitCode,
      0,
      "Expected API process to exit with non-zero status",
    );
    const combinedOutput = `${this.apiStartResult.stderr}\n${this.apiStartResult.stdout}`;
    assert.ok(
      combinedOutput.includes(
        "Cloudflare's CDN terms only allow video stored on Cloudflare",
      ),
      `Expected startup error message to mention Cloudflare's CDN terms, got:\n${combinedOutput}`,
    );
  },
);

When(
  "a media playlist is generated for a playback session",
  function (this: SigningWorld) {
    this.sessionExpiresAt = new Date(Date.now() + 3600_000);
    const env = parseEnv(this.buildApiEnv(this.apiEnvOverrides));
    const cdn = createCdnClientFromEnv(env);
    const template = buildSampleTemplate("00112233445566778899aabbccddeeff");
    this.generatedMediaPlaylist = renderMediaPlaylist({
      template,
      mediaPrefix: SAMPLE_MEDIA_PREFIX,
      cdn,
      resolveKeyUri: (keyId) =>
        `https://api.example.com/keys/vid_01/${keyId}?token=session_bdd`,
      segmentQuery: cdn.signPrefix(SAMPLE_VERSION_PREFIX, this.sessionExpiresAt),
    });
  },
);

Then(
  "every segment URL starts with {string}",
  function (this: OpenVodWorld, expectedPrefix: string) {
    assert.ok(
      this.generatedMediaPlaylist,
      "Expected generated media playlist to be present",
    );
    const segmentUrls = extractPlaylistSegmentUrls(this.generatedMediaPlaylist);
    assert.ok(segmentUrls.length > 0, "Expected playlist to contain segment URLs");
    for (const url of segmentUrls) {
      assert.ok(
        url.startsWith(expectedPrefix),
        `Expected segment URL "${url}" to start with "${expectedPrefix}"`,
      );
    }
  },
);

Given(
  "videos were packaged while CDN_DRIVER was {string}",
  async function (this: OpenVodWorld, initialDriver: string) {
    const contentKey = randomBytes(16);
    const iv = randomBytes(16);
    const seg0Plain = createMpegTsPayload(0x11);
    const seg1Plain = createMpegTsPayload(0x22);

    this.packagedSegments.clear();
    this.packagedSegments.set(`/${SAMPLE_MEDIA_PREFIX}/seg_00000.ts`, {
      plaintext: seg0Plain,
      ciphertext: encryptSegment(seg0Plain, contentKey, iv),
      iv,
      contentKey,
    });
    this.packagedSegments.set(`/${SAMPLE_MEDIA_PREFIX}/seg_00001.ts`, {
      plaintext: seg1Plain,
      ciphertext: encryptSegment(seg1Plain, contentKey, iv),
      iv,
      contentKey,
    });

    await this.startLocalMediaServer();

    const template = buildSampleTemplate(iv.toString("hex"));
    this.packagedTemplate = template;
    this.packagedTemplateSnapshot = template;

    assert.equal(
      template.includes("https://"),
      false,
      "Packaged playlist template must not embed CDN URLs",
    );

    const initialEnvOverrides: Record<string, string | undefined> = {
      CDN_DRIVER: initialDriver,
      CDN_BASE_URL: "https://media.example.com",
      S3_ENDPOINT:
        initialDriver === "cloudflare" ? SAMPLE_R2_ENDPOINT : this.s3Endpoint,
    };

    const startOutcome = await this.startApiProcess(initialEnvOverrides);
    assert.equal(
      startOutcome.exited,
      false,
      `Expected initial API to boot cleanly, stderr=${startOutcome.stderr}`,
    );

    const initialCdn = createCdnClientFromEnv(
      parseEnv(this.buildApiEnv(initialEnvOverrides)),
    );
    this.previousMediaPlaylist = renderMediaPlaylist({
      template,
      mediaPrefix: SAMPLE_MEDIA_PREFIX,
      cdn: initialCdn,
      resolveKeyUri: (keyId) =>
        `${this.spawnedApiUrl}/keys/vid_01/${keyId}?token=session_before`,
    });
  },
);

When(
  "the operator sets CDN_DRIVER to {string} and restarts the API",
  async function (this: OpenVodWorld, nextDriver: string) {
    assert.ok(this.packagedTemplate, "Expected packaged template fixture");
    assert.ok(this.localMediaBaseUrl, "Expected local media origin URL");

    this.apiEnvOverrides = {
      CDN_DRIVER: nextDriver,
      CDN_BASE_URL: this.localMediaBaseUrl,
      S3_ENDPOINT: this.s3Endpoint,
    };

    const restartOutcome = await this.startApiProcess(this.apiEnvOverrides);
    assert.equal(
      restartOutcome.exited,
      false,
      `Expected restarted API to boot cleanly, stderr=${restartOutcome.stderr}`,
    );

    const restartedCdn = createCdnClientFromEnv(
      parseEnv(this.buildApiEnv(this.apiEnvOverrides)),
    );
    this.generatedMediaPlaylist = renderMediaPlaylist({
      template: this.packagedTemplate,
      mediaPrefix: SAMPLE_MEDIA_PREFIX,
      cdn: restartedCdn,
      resolveKeyUri: (keyId) =>
        `${this.spawnedApiUrl}/keys/vid_01/${keyId}?token=session_after`,
    });
  },
);

Then("new playback sessions use the generic CDN URLs", function (this: OpenVodWorld) {
  assert.ok(this.previousMediaPlaylist, "Expected previous playlist");
  assert.ok(this.generatedMediaPlaylist, "Expected new playlist");
  assert.ok(this.localMediaBaseUrl, "Expected local generic CDN base URL");

  const prevUrls = extractPlaylistSegmentUrls(this.previousMediaPlaylist);
  assert.ok(prevUrls.every((url) => url.startsWith("https://media.example.com/")));

  const nextUrls = extractPlaylistSegmentUrls(this.generatedMediaPlaylist);
  assert.ok(nextUrls.length > 0);
  for (const url of nextUrls) {
    assert.ok(
      url.startsWith(`${this.localMediaBaseUrl}/`),
      `Expected restarted session URL "${url}" to start with "${this.localMediaBaseUrl}/"`,
    );
  }
});

Then(
  "the videos play without being repackaged",
  async function (this: OpenVodWorld) {
    assert.equal(
      this.packagedTemplate,
      this.packagedTemplateSnapshot,
      "Expected packaged playlist template to remain unchanged",
    );
    assert.ok(this.generatedMediaPlaylist, "Expected generated playlist");

    const segmentUrls = extractPlaylistSegmentUrls(this.generatedMediaPlaylist);
    assert.equal(segmentUrls.length, this.packagedSegments.size);

    for (const url of segmentUrls) {
      const res = await fetch(url);
      assert.equal(res.status, 200, `Expected 200 fetching segment ${url}`);
      const cacheControl = res.headers.get("cache-control") ?? "";
      assert.ok(
        cacheControl.includes("immutable"),
        `Expected immutable Cache-Control on ${url}, got "${cacheControl}"`,
      );

      const pathname = new URL(url).pathname;
      const fixture = this.packagedSegments.get(pathname);
      assert.ok(fixture, `Expected fixture for ${pathname}`);

      const encryptedBytes = Buffer.from(await res.arrayBuffer());
      const decrypted = decryptSegment(
        encryptedBytes,
        fixture.contentKey,
        fixture.iv,
      );
      assert.deepEqual(
        decrypted,
        fixture.plaintext,
        `Expected decrypted segment bytes to match original MPEG-TS payload for ${pathname}`,
      );
    }
  },
);

// --- Signed segment URLs ---

const hmac = (message: string): string =>
  createHmac("sha256", SIGNING_KEY).update(message).digest("base64url");

/** Checks a signature as the CDN does. Returns when it expires, and the folder that it opens. */
function readSignature(signing: string, url: URL): { expires: number; folder: string } {
  const query = url.searchParams;
  if (signing === "cloudfront") {
    const decode = (name: string): Buffer =>
      Buffer.from(
        query.get(name)!.replaceAll("-", "+").replaceAll("_", "=").replaceAll("~", "/"),
        "base64",
      );
    const policy = decode("Policy");
    const isValid = createVerify("RSA-SHA1")
      .update(policy)
      .verify(cloudFrontKeys.publicKey, decode("Signature"));
    assert.ok(isValid, "CloudFront would not accept this signature");
    const [statement] = JSON.parse(policy.toString()).Statement;
    return {
      expires: statement.Condition.DateLessThan["AWS:EpochTime"],
      folder: statement.Resource.replace(/\*$/, ""),
    };
  }
  const expires = query.get("expires")!;
  if (signing === "bunny") {
    const path = query.get("token_path")!;
    assert.equal(query.get("token"), `HS256-${hmac(`${path}${expires}token_path=${path}`)}`);
    return { expires: Number(expires), folder: `${url.origin}${path}` };
  }
  const path = query.get("path")!;
  assert.equal(query.get("signature"), hmac(`${path}\n${expires}`));
  return { expires: Number(expires), folder: `${url.origin}${path}` };
}

Then(
  "every segment URL carries a signature that expires with the session",
  function (this: SigningWorld) {
    const urls = extractPlaylistSegmentUrls(this.generatedMediaPlaylist!);
    assert.ok(urls.length > 0);
    for (const url of urls) {
      const signature = readSignature(this.apiEnvOverrides.CDN_SIGNING!, new URL(url));
      assert.equal(signature.expires, Math.floor(this.sessionExpiresAt.getTime() / 1000));
      assert.equal(signature.folder, `https://media.example.com/${SAMPLE_VERSION_PREFIX}`);
      assert.ok(url.startsWith(signature.folder));
    }
  },
);

Given(
  "a CDN that refuses segments without a valid signature",
  async function (this: SigningWorld) {
    await useSharedVideo(this, "v1", { seconds: 900 });
    this.edge = await startSigningEdge(SIGNING_KEY);
    this.cleanups.push(this.edge.close);
    await this.startInstance({
      CDN_BASE_URL: this.edge.url,
      CDN_SIGNING: "hmac",
      CDN_SIGNING_KEY: SIGNING_KEY,
    });
    // The player of the Compose stack, but with the API of this scenario.
    const page = await this.openPage();
    await page.route("**/config.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.__OPEN_VOD__ = ${JSON.stringify({ apiUrl: this.spawnedApiUrl })};`,
      }),
    );
  },
);

Then(
  "a part that was not loaded before plays with the new signature",
  async function (this: SigningWorld) {
    // The player loads at most ten minutes ahead.
    await sendToPlayer(this, "setCurrentTime", 800);
    await this.waitForPlayback("the end of the video to play", (state) => state.time > 801);
    const { served, refused } = this.edge;
    assert.equal(new Set(served).size, 2, `signatures: ${[...new Set(served)].join(", ")}`);
    assert.deepEqual(refused, []);
  },
);

// --- Purge ---

interface PurgeWorld extends OpenVodWorld {
  purgeApi: PurgeApi;
  purgeDriver: string;
}

Given(
  "an instance that may purge the CDN {string}",
  async function (this: PurgeWorld, driver: string) {
    this.purgeDriver = driver;
    this.purgeApi = await startPurgeApi();
    this.cleanups.push(this.purgeApi.close);
    await this.useOwnDatabase();
    const env = {
      CDN_DRIVER: driver,
      CDN_ZONE_ID: driver === "cloudfront" ? "E2EXAMPLE" : undefined,
      CDN_API_TOKEN: driver === "bunny" ? "bunny-api-key" : undefined,
      CDN_API_URL: this.purgeApi.url,
    };
    await this.startInstance(env);
    this.startWorkerProcess({ ...env, WORKER_POLL_INTERVAL_SECONDS: "0.5" });
  },
);

Given("the purge API of the CDN is down", function (this: PurgeWorld) {
  this.purgeApi.isDown = true;
});

When("the purge API of the CDN is back", function (this: PurgeWorld) {
  assert.deepEqual(this.purgeApi.requests, []);
  this.purgeApi.isDown = false;
});

Then("the CDN purge API is called for the video's media prefix", function (this: PurgeWorld) {
  const base = this.buildApiEnv().CDN_BASE_URL!;
  const { requests } = this.purgeApi;
  assert.ok(requests.length > 0, "The purge API was not called");
  const folder = `/videos/${this.currentVideoId}/*`;
  if (this.purgeDriver === "bunny") {
    const purged = requests.map(({ query }) => query.get("url"));
    assert.ok(purged.includes(`${base}${folder}`), purged.join(", "));
    assert.ok(requests.every(({ path, headers }) => path === "/purge" && headers.accesskey === "bunny-api-key"));
    return;
  }
  const [request] = requests;
  assert.equal(request!.path, "/2020-05-31/distribution/E2EXAMPLE/invalidation");
  assert.ok(request!.body.includes(`<Path>${folder}</Path>`), request!.body);
  assert.match(String(request!.headers.authorization), /^AWS4-HMAC-SHA256 /);
});
