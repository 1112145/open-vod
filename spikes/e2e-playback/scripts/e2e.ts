// End to end: upload -> transcode -> AES-128 package -> session -> playlists -> key -> decrypt -> decode.
// Starts the server itself unless E2E_EXTERNAL=1. Talks to it only over HTTP, like a real client,
// and signs embed tokens with its own code rather than the server's.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createDecipheriv, createHmac } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

if (existsSync(".env")) process.loadEnvFile(".env");
const execFileAsync = promisify(execFile);
const BASE = (process.env.PUBLIC_URL || "http://localhost:8080").replace(/\/$/, "");
const API_KEY = process.env.API_KEY ?? "";
const EMBED_SECRET = process.env.EMBED_SECRET ?? "";
const MiB = 1024 * 1024;
const TEST_VIDEO = "tmp/test-720p.mp4";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}
const checks: Check[] = [];

function check(name: string, ok: boolean, detail = ""): boolean {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  [${detail}]` : ""}`);
  return ok;
}

async function api(path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${API_KEY}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

function signToken(claims: object, secret = EMBED_SECRET): string {
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = enc({ alg: "HS256", typ: "JWT", kid: "k1" });
  const body = enc(claims);
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}

async function makeTestVideo() {
  if (existsSync(TEST_VIDEO)) return;
  mkdirSync("tmp", { recursive: true });
  // 24 s of 720p at a constant 15 Mb/s (~45 MB), so the upload needs three 16 MiB parts.
  await execFileAsync("ffmpeg", [
    "-hide_banner", "-v", "error", "-y",
    "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", "24", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-b:v", "15M", "-minrate", "15M", "-maxrate", "15M", "-bufsize", "15M", "-x264-params", "nal-hrd=cbr",
    "-c:a", "aac", "-b:a", "128k", TEST_VIDEO,
  ]);
}

async function startServer(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { stdio: ["ignore", "inherit", "inherit"] });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return child;
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  child.kill();
  throw new Error("server did not start");
}

async function scenario() {
  check("API refuses a request without the API key (401)", (await fetch(`${BASE}/v1/videos`)).status === 401);

  // --- Upload ------------------------------------------------------------------
  await makeTestVideo();
  const size = statSync(TEST_VIDEO).size;
  const created = await api("/v1/videos", { title: "e2e test" });
  check("create a video", created.status === 201, `status ${created.status}`);
  const id: string = created.body.id;

  const up = await api(`/v1/videos/${id}/uploads`, { size, contentType: "video/mp4" });
  if (!check("start a multipart upload", up.status === 201, `status ${up.status} ${up.body.error ?? ""}`)) return;
  const { uploadId, partSize, parts } = up.body as {
    uploadId: string;
    partSize: number;
    parts: { partNumber: number; size: number; url: string }[];
  };
  check("part size is a whole number of MiB, at least 16 MiB", partSize % MiB === 0 && partSize >= 16 * MiB, `${partSize / MiB} MiB`);
  check(
    "every part but the last has the same size, and the parts add up to the file",
    parts.length >= 2 &&
      parts.slice(0, -1).every((p) => p.size === partSize) &&
      parts.reduce((sum, p) => sum + p.size, 0) === size,
    `${parts.length} parts for ${(size / MiB).toFixed(1)} MiB`,
  );
  check("presigned part URLs carry no checksum parameters", parts.every((p) => !/x-amz-(sdk-)?checksum/i.test(p.url)));

  const etags: { partNumber: number; etag: string }[] = [];
  const fd = openSync(TEST_VIDEO, "r");
  try {
    for (const part of parts) {
      const chunk = Buffer.alloc(part.size);
      readSync(fd, chunk, 0, part.size, (part.partNumber - 1) * partSize);
      const res = await fetch(part.url, { method: "PUT", body: chunk });
      const etag = res.headers.get("etag");
      if (res.ok && etag) etags.push({ partNumber: part.partNumber, etag });
    }
  } finally {
    closeSync(fd);
  }
  check("every part is accepted with an ETag", etags.length === parts.length, `${etags.length}/${parts.length}`);
  const done = await api(`/v1/videos/${id}/uploads/complete`, { uploadId, parts: etags });
  if (!check("complete the upload", done.status === 202, `status ${done.status} ${done.body.error ?? ""}`)) return;

  // --- Processing --------------------------------------------------------------
  const started = Date.now();
  let video = (await api(`/v1/videos/${id}`)).body;
  while (video.status !== "ready" && video.status !== "failed" && Date.now() - started < 300_000) {
    await sleep(1000);
    video = (await api(`/v1/videos/${id}`)).body;
  }
  const took = ((Date.now() - started) / 1000).toFixed(0);
  if (!check("transcode and package", video.status === "ready", `${video.status} after ${took} s ${video.error ?? ""}`)) return;
  const sizes = (video.renditions ?? []).map((r: { width: number; height: number }) => `${r.width}x${r.height}`).join(", ");
  check("renditions are 640x360 and 1280x720", sizes === "640x360, 1280x720", sizes);

  // --- Session, playlists, segments, key ----------------------------------------
  const created2 = await api(`/v1/videos/${id}/playback-sessions`, { viewer: "e2e" });
  if (!check("open a playback session with the API key", created2.status === 201, `status ${created2.status}`)) return;
  const { sessionId, playlistUrl } = created2.body as { sessionId: string; playlistUrl: string };

  const master = await fetch(playlistUrl);
  const masterText = await master.text();
  check("master playlist is not cacheable", master.headers.get("cache-control") === "no-store");
  const variants = masterText.split("\n").filter((l) => l.startsWith("#EXT-X-STREAM-INF"));
  check(
    "master lists 2 variants with BANDWIDTH, AVERAGE-BANDWIDTH, CODECS and RESOLUTION",
    variants.length === 2 &&
      variants.every(
        (l) =>
          /[:,]BANDWIDTH=\d+/.test(l) &&
          /AVERAGE-BANDWIDTH=\d+/.test(l) &&
          /CODECS="avc1\.4d40[0-9a-f]{2},mp4a\.40\.2"/.test(l) &&
          /RESOLUTION=\d+x\d+/.test(l),
      ),
    variants.map((l) => `${/RESOLUTION=([^,]+)/.exec(l)?.[1]} @ ${Math.round(Number(/[:,]BANDWIDTH=(\d+)/.exec(l)?.[1]) / 1000)} kb/s`).join(", "),
  );

  const variantUrl = masterText.split("\n").filter((l) => l && !l.startsWith("#")).at(-1) ?? "";
  const variant = await fetch(variantUrl);
  const variantText = await variant.text();
  check("variant playlist is not cacheable", variant.headers.get("cache-control") === "no-store");
  const keyLine = variantText.split("\n").find((l) => l.startsWith("#EXT-X-KEY")) ?? "";
  const keyUri = /URI="([^"]+)"/.exec(keyLine)?.[1] ?? "";
  const ivHex = /IV=0x([0-9a-fA-F]{32})/.exec(keyLine)?.[1] ?? "";
  check(
    "variant has an AES-128 key line bound to this session, with an IV",
    keyLine.includes("METHOD=AES-128") && keyUri.includes(`s=${sessionId}`) && ivHex.length === 32,
    keyUri.replace(sessionId, "<session>"),
  );

  const segmentUrl = variantText.split("\n").find((l) => l && !l.startsWith("#")) ?? "";
  const segment = await fetch(segmentUrl);
  const segmentBytes = Buffer.from(await segment.arrayBuffer());
  check("segments are served as immutable", (segment.headers.get("cache-control") ?? "").includes("immutable"));
  check(
    "segment bytes are encrypted",
    segmentBytes.length > 0 && segmentBytes.length % 16 === 0 && segmentBytes[0] !== 0x47,
    `${segmentBytes.length} bytes, first byte 0x${segmentBytes[0]?.toString(16)}`,
  );

  const keyRes = await fetch(keyUri);
  const key = Buffer.from(await keyRes.arrayBuffer());
  check(
    "key server returns 16 bytes that are not cacheable",
    keyRes.status === 200 && key.length === 16 && keyRes.headers.get("cache-control") === "no-store",
    `status ${keyRes.status}`,
  );
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, Buffer.from(ivHex, "hex"));
    const plain = Buffer.concat([decipher.update(segmentBytes), decipher.final()]);
    check("the key and IV decrypt the segment into MPEG-TS", plain[0] === 0x47 && plain.length % 188 === 0, `${plain.length} bytes`);
  } catch (err) {
    check("the key and IV decrypt the segment into MPEG-TS", false, String(err));
  }

  // FFmpeg as an independent HLS client: it follows the playlists, fetches the key itself and decodes.
  try {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      ["-hide_banner", "-v", "error", "-i", playlistUrl, "-t", "8", "-f", "null", "-", "-progress", "pipe:1", "-nostats"],
      { maxBuffer: 16 * MiB },
    );
    const frames = Math.max(0, ...[...stdout.matchAll(/frame=(\d+)/g)].map((m) => Number(m[1])));
    check("FFmpeg decodes 8 s through the session playlist", frames >= 200, `${frames} frames`);
  } catch (err) {
    check("FFmpeg decodes 8 s through the session playlist", false, String((err as { stderr?: string }).stderr ?? err).slice(0, 200));
  }

  // --- Refusals -----------------------------------------------------------------
  const keyId = new URL(keyUri).pathname.split("/").pop() ?? "";
  check("key without a session is refused (401)", (await fetch(`${BASE}/keys/${keyId}`)).status === 401);
  check("key with an unknown session is refused (403)", (await fetch(`${BASE}/keys/${keyId}?s=${crypto.randomUUID()}`)).status === 403);
  check("a session cannot fetch another key (403)", (await fetch(`${BASE}/keys/${crypto.randomUUID()}?s=${sessionId}`)).status === 403);

  const revoked = await api(`/v1/playback-sessions/${sessionId}/revoke`, {});
  check("revoke the session", revoked.status === 200);
  check("a revoked session gets no key (403)", (await fetch(keyUri)).status === 403);
  check("a revoked session gets no playlist (403)", (await fetch(playlistUrl)).status === 403);

  const shortLived = await api(`/v1/videos/${id}/playback-sessions`, { viewer: "e2e", ttlSeconds: 1 });
  await sleep(1500);
  check(
    "an expired session gets no key (403)",
    (await fetch(`${BASE}/keys/${keyId}?s=${shortLived.body.sessionId}`)).status === 403,
  );

  // --- Embed tokens -------------------------------------------------------------
  const now = Math.floor(Date.now() / 1000);
  const exchange = (token: string) =>
    fetch(`${BASE}/play/sessions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  const good = await exchange(signToken({ vid: id, sub: "viewer-42", wm: "viewer-42@example.com", exp: now + 300 }));
  const goodBody = (await good.json()) as { playlistUrl: string; watermark: string };
  check("a valid embed token opens a session and carries the watermark", good.status === 201 && goodBody.watermark === "viewer-42@example.com", `status ${good.status}`);
  check("its playlist loads", (await fetch(goodBody.playlistUrl)).status === 200);
  const [head, , sig] = signToken({ vid: id, exp: now + 300 }).split(".");
  const forgedBody = Buffer.from(JSON.stringify({ vid: id, exp: now + 86_400 })).toString("base64url");
  check("a tampered token is refused (401)", (await exchange(`${head}.${forgedBody}.${sig}`)).status === 401);
  check("an expired token is refused (401)", (await exchange(signToken({ vid: id, exp: now - 10 }))).status === 401);
  check("a token signed with another secret is refused (401)", (await exchange(signToken({ vid: id, exp: now + 300 }, "wrong-secret"))).status === 401);
  check("a token for an unknown video is refused (404)", (await exchange(signToken({ vid: crypto.randomUUID(), exp: now + 300 }))).status === 404);

  const embed = await fetch(`${BASE}/embed/${id}`);
  check("the embed page sends CSP frame-ancestors", embed.status === 200 && (embed.headers.get("content-security-policy") ?? "").includes("frame-ancestors"));
}

let server: ChildProcess | undefined;
try {
  if (process.env.E2E_EXTERNAL !== "1") server = await startServer();
  await scenario();
} catch (err) {
  check("run without errors", false, String(err));
} finally {
  server?.kill("SIGTERM");
}
const failed = checks.filter((c) => !c.ok);
mkdirSync("tmp", { recursive: true });
writeFileSync("tmp/e2e-results.json", JSON.stringify({ at: new Date().toISOString(), base: BASE, checks }, null, 2));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
