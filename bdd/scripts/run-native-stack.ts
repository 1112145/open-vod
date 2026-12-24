import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { Client } from "pg";
import { appEnv, repoRoot, stackEnv } from "../support/stack.js";
import { waitFor, waitForHttp } from "../support/wait.js";
import { runCucumber } from "./cucumber.js";

/*
 * Starts what a viewer needs as plain processes, for machines without Docker, such as the Macs of
 * GitHub. Postgres, SeaweedFS ("weed") and FFmpeg have to be on the PATH, and `pnpm build` done.
 */

const { SEAWEEDFS_S3_PORT, POSTGRES_PORT } = stackEnv();
const storageUrl = `http://localhost:${SEAWEEDFS_S3_PORT}`;
const env = stackEnv({
  ...process.env,
  OPEN_VOD_DATABASE_URL: `postgres://openvod@localhost:${POSTGRES_PORT}/postgres`,
  OPEN_VOD_S3_ENDPOINT: storageUrl,
  OPEN_VOD_MEDIA_URL: `${storageUrl}/open-vod-media`,
});
const settings = {
  ...appEnv(env),
  PORT: env.API_PORT,
  WORKER_POLL_INTERVAL_SECONDS: "0.5",
  // Players then need the key server every 30 seconds of video, and not only at the start.
  KEY_ROTATION_SEGMENTS: "5",
};

const dir = mkdtempSync(join(tmpdir(), "open-vod-native-"));
const services = new Map<string, ChildProcess>();
let reportCrash: (error: Error) => void;
/** Rejects when a service stops before its time. */
const crash = new Promise<never>((_resolve, reject) => {
  reportCrash = reject;
});

function run(command: string, args: string[]): void {
  const { status, error } = spawnSync(command, args, {
    cwd: repoRoot,
    env: { ...process.env, ...settings },
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (status !== 0) throw error ?? new Error(`${command} ended with status ${status}`);
}

function start(name: string, command: string, args: string[], cwd = repoRoot): void {
  const log = openSync(join(dir, `${name}.log`), "w");
  const service = spawn(command, args, {
    cwd,
    // Postgres refuses to start on a Mac without a locale.
    env: { ...process.env, LC_ALL: "C", ...settings },
    stdio: ["ignore", log, log],
  });
  service.on("error", (error) => reportCrash(error));
  service.on("exit", (code) => reportCrash(new Error(`${name} stopped with status ${code}`)));
  services.set(name, service);
}

async function startStorage(): Promise<void> {
  const config = JSON.parse(
    readFileSync(join(repoRoot, "deploy/compose/seaweedfs-s3.json"), "utf8"),
  ) as { identities: unknown[] };
  // The media bucket is public, as behind a CDN.
  config.identities.push({ name: "anonymous", actions: ["Read:open-vod-media"] });
  const configPath = join(dir, "seaweedfs-s3.json");
  writeFileSync(configPath, JSON.stringify(config));
  const buckets = [settings.S3_BUCKET_PRIVATE, settings.S3_BUCKET_MEDIA];
  const data = join(dir, "seaweedfs");
  mkdirSync(data);
  start("seaweedfs", "weed", [
    "-logtostderr", "mini", `-dir=${data}`, "-ip=127.0.0.1", "-ip.bind=127.0.0.1",
    `-s3.port=${SEAWEEDFS_S3_PORT}`, `-s3.config=${configPath}`, `-bucket=${buckets.join()}`,
  ]);
  const s3 = new S3Client({
    endpoint: storageUrl,
    region: settings.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: settings.S3_ACCESS_KEY_ID,
      secretAccessKey: settings.S3_SECRET_ACCESS_KEY,
    },
  });
  for (const Bucket of buckets) {
    await waitFor(`the bucket ${Bucket}`, () =>
      s3.send(new HeadBucketCommand({ Bucket })).then(() => true, () => false),
    );
  }
  s3.destroy();
}

async function startDatabase(): Promise<void> {
  const data = join(dir, "postgres");
  run("initdb", ["-D", data, "-U", "openvod", "--auth=trust", "--encoding=UTF8", "--no-locale"]);
  start("postgres", "postgres", [
    "-D", data, "-p", POSTGRES_PORT, "-c", "unix_socket_directories=", "-c", "fsync=off",
  ]);
  await waitFor("Postgres", async () => {
    const client = new Client({ connectionString: env.OPEN_VOD_DATABASE_URL });
    return client.connect().then(() => client.end().then(() => true), () => false);
  });
  run(process.execPath, ["apps/api/dist/migrate.js"]);
}

async function startAll(): Promise<void> {
  await Promise.all([startDatabase(), startStorage()]);
  start("api", process.execPath, ["apps/api/dist/index.js"]);
  start("worker", process.execPath, ["apps/worker/dist/index.js"]);
  start(
    "player",
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--port", env.PLAYER_PORT, "--strictPort"],
    join(repoRoot, "apps/player"),
  );
  await Promise.all([
    waitForHttp(`${env.OPEN_VOD_API_URL}/readyz`),
    waitForHttp(`${env.OPEN_VOD_PLAYER_URL}/config.js`),
  ]);
}

async function stopAll(): Promise<void> {
  crash.catch(() => undefined);
  for (const service of [...services.values()].reverse()) {
    if (service.pid === undefined || service.exitCode !== null) continue;
    const exited = new Promise((done) => service.once("exit", done));
    service.kill();
    await exited;
  }
  rmSync(dir, { recursive: true, force: true });
}

let exitCode = 1;
try {
  await Promise.race([startAll(), crash]);
  exitCode = await Promise.race([runCucumber(env), crash]);
} finally {
  if (exitCode !== 0) {
    for (const name of services.keys()) {
      const log = readFileSync(join(dir, `${name}.log`), "utf8");
      console.error(`--- ${name}\n${log.split("\n").slice(-40).join("\n")}`);
    }
  }
  await stopAll();
}

process.exit(exitCode);
