import { spawnSync } from "node:child_process";
import { composeArgs, repoRoot, stackEnv } from "../support/stack.js";
import { waitFor, waitForHttp } from "../support/wait.js";
import { cucumberArgs, runCucumber } from "./cucumber.js";

const env = stackEnv();

function runDocker(args: string[]): void {
  const result = spawnSync("docker", args, { cwd: repoRoot, env, stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed with status ${result.status}`);
  }
}

async function waitForBuckets(): Promise<void> {
  await waitFor("the Garage buckets", async () => {
    const res = await fetch(`${env.OPEN_VOD_GARAGE_ADMIN_URL}/v1/bucket?list`, {
      headers: { Authorization: "Bearer dev-garage-admin-token" },
    }).catch(() => null);
    if (!res?.ok) return false;
    const buckets = (await res.json()) as { globalAliases?: string[] }[];
    const names = buckets.flatMap((bucket) => bucket.globalAliases ?? []);
    return ["open-vod-private", "open-vod-media"].every((name) => names.includes(name));
  });
}

let exitCode = 1;
try {
  runDocker([...composeArgs(env.OPEN_VOD_COMPOSE_PROJECT), "up", "-d", "--build"]);
  await Promise.all([
    waitForHttp(`${env.OPEN_VOD_API_URL}/readyz`),
    waitForHttp(`${env.OPEN_VOD_DASHBOARD_URL}/health`),
    waitForHttp(`${env.OPEN_VOD_PLAYER_URL}/health`),
    waitForHttp(env.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT, (status) => status < 500),
    waitForBuckets(),
  ]);
  exitCode = cucumberArgs.length > 0 ? await runCucumber(env) : 0;
} finally {
  if (process.env.BDD_KEEP_STACK !== "1") {
    try {
      // By name, to include the identity providers that a scenario has started.
      runDocker(["compose", "-p", env.OPEN_VOD_COMPOSE_PROJECT, "down", "-v"]);
    } catch (error) {
      console.error("Failed to tear down the test stack:", error);
    }
  }
}

process.exit(exitCode);
