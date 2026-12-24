import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  contentKeyAad,
  type ContentKeyRow,
  parseMasterKey,
  unwrapKey,
} from "@open-vod/core";
import { TEST_MASTER_KEY } from "../../support/stack.js";
import {
  createCleanVideo,
  createReadyVideo,
  findVersion,
  listKeys,
  readObject,
  startPackaging,
  waitForVersion,
} from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface PackageWorld extends OpenVodWorld {
  packaged?: PackagedFile[];
}

interface Segment {
  key: string;
  seconds: number;
  keyIndex: number;
  iv: Buffer;
}

interface PackagedFile {
  name: string;
  template: string;
  segments: Segment[];
}

const KEY_TAG_RE = /^#EXT-X-KEY:METHOD=AES-128,URI="\{\{KEY_URI:(\d+)\}\}",IV=0x([0-9a-f]{32})$/i;

/** Reads the playlist templates of the current video from the media bucket. */
async function readPackage(world: PackageWorld): Promise<PackagedFile[]> {
  if (world.packaged) return world.packaged;
  const prefix = `videos/${world.currentVideoId}/v1/`;
  const { renditions } = await findVersion(world, world.currentVideoId!, 1);
  world.packaged = [];
  for (const { name } of renditions) {
    const template = (await readObject(world, "media", `${prefix}${name}/index.m3u8`)).body.toString();
    const segments: Segment[] = [];
    let seconds = 0;
    let key: { index: number; iv: Buffer } | undefined;
    for (const line of template.split("\n")) {
      const tag = KEY_TAG_RE.exec(line);
      if (tag) key = { index: Number(tag[1]), iv: Buffer.from(tag[2]!, "hex") };
      else if (line.startsWith("#EXTINF:")) seconds = Number.parseFloat(line.slice(8));
      else if (line && !line.startsWith("#")) {
        assert.ok(key, "a segment comes after its key");
        segments.push({ key: `${prefix}${name}/${line}`, seconds, keyIndex: key.index, iv: key.iv });
      }
    }
    world.packaged.push({ name, template, segments });
  }
  return world.packaged;
}

async function contentKeys(world: OpenVodWorld): Promise<{ row: ContentKeyRow; key: Buffer }[]> {
  const { rows } = await world
    .getPool()
    .query<ContentKeyRow>("SELECT * FROM content_keys WHERE video_id = $1 ORDER BY key_index", [
      world.currentVideoId,
    ]);
  const masterKey = parseMasterKey(TEST_MASTER_KEY);
  return rows.map((row) => ({ row, key: unwrapKey(row.wrapped_key, contentKeyAad(row.id), masterKey) }));
}

Given("a video whose clean renditions are ready", async function (this: PackageWorld) {
  // 20 seconds, so the last segment is a short one.
  this.currentVideoId = await createCleanVideo(this, { renditions: ["360p", "720p"], seconds: 20 });
});

When(/^(?:the video|version 1 of a video) is packaged$/, async function (this: PackageWorld) {
  await startPackaging(this, this.currentVideoId!);
  await waitForVersion(this, this.currentVideoId!);
});

Then(
  "each rendition is split into MPEG-TS segments of {int} seconds",
  async function (this: PackageWorld, length: number) {
    const files = await readPackage(this);
    assert.deepEqual(files.map((file) => file.name), ["360p", "720p"]);
    for (const { segments } of files) {
      assert.equal(segments.length, Math.ceil(20 / length));
      for (const segment of segments.slice(0, -1)) {
        assert.ok(Math.abs(segment.seconds - length) < 0.1, `${segment.seconds}`);
      }
    }
  },
);

Then("only the last segment may be shorter", async function (this: PackageWorld) {
  for (const { segments } of await readPackage(this)) {
    assert.ok(Math.abs(segments.at(-1)!.seconds - 2) < 0.2, `${segments.at(-1)!.seconds}`);
  }
});

Then(
  "every segment in the media bucket is encrypted with AES-128-CBC and PKCS#7 padding",
  async function (this: PackageWorld) {
    const inPlaylists = (await readPackage(this)).flatMap((file) => file.segments.map((s) => s.key));
    const stored = await listKeys(this, "media", `videos/${this.currentVideoId}/`);
    assert.deepEqual(stored.filter((key) => key.endsWith(".ts")), inPlaylists.sort());
    for (const key of inPlaylists) {
      const { body } = await readObject(this, "media", key);
      // Padding adds 1 to 16 bytes, so a multiple of 188 becomes the next multiple of 16.
      assert.equal(body.length % 16, 0);
      assert.ok([0, 188, 376].some((offset) => body[offset] !== 0x47), `${key} is readable`);
    }
  },
);

Then(
  "every segment decrypts with its content key and the IV declared in its playlist",
  async function (this: PackageWorld) {
    const keys = await contentKeys(this);
    for (const { segments } of await readPackage(this)) {
      for (const segment of segments) {
        const { body } = await readObject(this, "media", segment.key);
        const { key } = keys.find(({ row }) => row.key_index === segment.keyIndex)!;
        // Throws when the PKCS#7 padding is wrong.
        const decipher = createDecipheriv("aes-128-cbc", key, segment.iv);
        const plain = Buffer.concat([decipher.update(body), decipher.final()]);
        assert.equal(plain.length % 188, 0);
        for (let at = 0; at < plain.length; at += 188) assert.equal(plain[at], 0x47);
      }
    }
  },
);

Then(
  "each media playlist template declares {string} with a key placeholder and an explicit IV",
  async function (this: PackageWorld, method: string) {
    for (const { name, template } of await readPackage(this)) {
      const tags = template.split("\n").filter((line) => line.startsWith("#EXT-X-KEY"));
      assert.ok(tags.length > 0, name);
      for (const tag of tags) {
        assert.ok(tag.includes(method));
        assert.match(tag, KEY_TAG_RE);
      }
    }
  },
);

Then("no playlist template contains a key URL or key bytes", async function (this: PackageWorld) {
  const keys = await contentKeys(this);
  for (const { template } of await readPackage(this)) {
    assert.ok(!/https?:/.test(template));
    for (const { key } of keys) {
      for (const encoding of ["hex", "base64", "base64url"] as const) {
        assert.ok(!template.toLowerCase().includes(key.toString(encoding).toLowerCase()));
      }
    }
  }
});

Then("no key file is written to any bucket", async function (this: PackageWorld) {
  const keys = await contentKeys(this);
  const id = this.currentVideoId!;
  for (const bucket of ["private", "media"] as const) {
    const names = (await listKeys(this, bucket, "")).filter((name) => name.includes(id));
    assert.ok(names.length > 0);
    for (const name of names) {
      const { body } = await readObject(this, bucket, name);
      for (const { key } of keys) assert.ok(!body.includes(key), `${bucket}: ${name}`);
    }
  }
});

Then(
  "the content key is stored in the database wrapped with the master key",
  async function (this: PackageWorld) {
    const [entry, ...others] = await contentKeys(this);
    assert.equal(others.length, 0);
    assert.equal(entry!.key.length, 16);
    const stored = JSON.stringify(entry!.row);
    for (const encoding of ["hex", "base64", "base64url"] as const) {
      assert.ok(!stored.includes(entry!.key.toString(encoding)));
    }
    assert.throws(() =>
      unwrapKey(entry!.row.wrapped_key, contentKeyAad(entry!.row.id), Buffer.alloc(32, 7)),
    );
  },
);

Given("KEY_ROTATION_SEGMENTS is {int}", async function (this: PackageWorld, every: number) {
  await this.recreateWorker({ KEY_ROTATION_SEGMENTS: String(every) });
});

When("a video of {int} segments is packaged", async function (this: PackageWorld, count: number) {
  this.currentVideoId = await createReadyVideo(this, "Long", { seconds: count * 6 });
});

Then("its playlists use {int} distinct content keys", async function (this: PackageWorld, count: number) {
  for (const { segments } of await readPackage(this)) {
    assert.equal(segments.length, 60);
    assert.equal(new Set(segments.map((segment) => segment.keyIndex)).size, count);
  }
  const keys = await contentKeys(this);
  assert.equal(new Set(keys.map(({ key }) => key.toString("hex"))).size, count);
});

/** Attributes of each #EXT-X-STREAM-INF tag, by rendition name. */
async function readVariants(world: PackageWorld): Promise<Map<string, Record<string, string>>> {
  const { body } = await readObject(world, "media", `videos/${world.currentVideoId}/v1/master.m3u8`);
  const variants = [...body.toString().matchAll(/^#EXT-X-STREAM-INF:(.+)$/gm)].map((match) =>
    Object.fromEntries(
      [...match[1]!.matchAll(/([A-Z-]+)=("[^"]*"|[^,]*)/g)].map((m) => [m[1]!, m[2]!.replaceAll('"', "")]),
    ),
  );
  return new Map(variants.map((variant) => [variant.NAME!, variant]));
}

/** Bits per second of each segment as viewers download it. */
async function segmentRates(world: PackageWorld, file: PackagedFile) {
  const sizes: { bits: number; seconds: number }[] = [];
  for (const segment of file.segments) {
    const { body } = await readObject(world, "media", segment.key);
    sizes.push({ bits: body.length * 8, seconds: segment.seconds });
  }
  return sizes;
}

const isClose = (actual: number, expected: number): boolean =>
  Math.abs(actual - expected) / expected < 0.01;

Then(
  "each variant's BANDWIDTH is the peak bitrate measured from its segments",
  async function (this: PackageWorld) {
    const variants = await readVariants(this);
    for (const file of await readPackage(this)) {
      const peak = Math.max(...(await segmentRates(this, file)).map((s) => s.bits / s.seconds));
      const declared = Number(variants.get(file.name)!.BANDWIDTH);
      assert.ok(isClose(declared, peak), `${file.name}: ${declared}, measured ${peak}`);
    }
  },
);

Then(
  "each variant's AVERAGE-BANDWIDTH is the average bitrate measured from its segments",
  async function (this: PackageWorld) {
    const variants = await readVariants(this);
    for (const file of await readPackage(this)) {
      const rates = await segmentRates(this, file);
      const average =
        rates.reduce((sum, s) => sum + s.bits, 0) / rates.reduce((sum, s) => sum + s.seconds, 0);
      const declared = Number(variants.get(file.name)!["AVERAGE-BANDWIDTH"]);
      assert.ok(isClose(declared, average), `${file.name}: ${declared}, measured ${average}`);
    }
  },
);

Then("each variant declares CODECS and RESOLUTION", async function (this: PackageWorld) {
  const variants = await readVariants(this);
  assert.equal(variants.get("360p")!.RESOLUTION, "640x360");
  assert.equal(variants.get("720p")!.RESOLUTION, "1280x720");
  for (const { CODECS } of variants.values()) assert.match(CODECS!, /^avc1\.[0-9a-f]{6},mp4a\.40\.2$/i);
});

Then(
  "its segments are stored under a media prefix that ends with {string}",
  async function (this: PackageWorld, ending: string) {
    const { media_prefix: prefix } = await findVersion(this, this.currentVideoId!, 1);
    assert.ok(prefix!.endsWith(ending));
    assert.ok((await listKeys(this, "media", prefix!)).length > 0);
  },
);

Then(
  /^every segment is stored with "Cache-Control: ([^"]+)"$/,
  async function (this: PackageWorld, value: string) {
    for (const { segments } of await readPackage(this)) {
      for (const segment of segments) {
        assert.equal((await readObject(this, "media", segment.key)).cacheControl, value);
      }
    }
  },
);

Given("a packaged video at version 1", async function (this: PackageWorld) {
  await startPackaging(this, this.currentVideoId!);
  assert.equal((await waitForVersion(this, this.currentVideoId!)).version, 1);
});

When("an admin repackages the video", async function (this: PackageWorld) {
  await this.client.videos.repackage(this.currentVideoId!);
});

Then(
  "version {int} is built from the stored clean renditions",
  async function (this: PackageWorld, version: number) {
    const next = await waitForVersion(this, this.currentVideoId!);
    const first = await findVersion(this, this.currentVideoId!, 1);
    assert.equal(next.version, version);
    assert.deepEqual(next.clean_renditions, first.clean_renditions);
    assert.notEqual(next.media_prefix, first.media_prefix);
  },
);

Then("no {string} job runs", async function (this: PackageWorld, queue: string) {
  const res = await this.getPool().query("SELECT 1 FROM jobs WHERE video_id = $1 AND queue = $2", [
    this.currentVideoId,
    queue,
  ]);
  assert.equal(res.rowCount, 0);
});
