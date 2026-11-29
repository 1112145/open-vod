import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const bddDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(bddDir, "..");
const composeProject = process.env.OPEN_VOD_COMPOSE_PROJECT ?? "open-vod-bdd";

const rawArgs = process.argv.slice(2);
const cleanedArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
const runE2eSmoke = cleanedArgs.includes("--e2e-smoke");
const cucumberArgs = cleanedArgs.filter((arg) => arg !== "--e2e-smoke");

const stackEnv: NodeJS.ProcessEnv = {
  ...process.env,
  POSTGRES_PORT: process.env.POSTGRES_PORT ?? "15432",
  GARAGE_S3_PORT: process.env.GARAGE_S3_PORT ?? "13900",
  GARAGE_WEB_PORT: process.env.GARAGE_WEB_PORT ?? "13902",
  GARAGE_ADMIN_PORT: process.env.GARAGE_ADMIN_PORT ?? "13903",
  SEAWEEDFS_S3_PORT: process.env.SEAWEEDFS_S3_PORT ?? "18333",
  API_PORT: process.env.API_PORT ?? "13000",
  DASHBOARD_PORT: process.env.DASHBOARD_PORT ?? "15173",
  PLAYER_PORT: process.env.PLAYER_PORT ?? "15174",
  OPEN_VOD_COMPOSE_PROJECT: composeProject,
};

stackEnv.OPEN_VOD_API_URL =
  process.env.OPEN_VOD_API_URL ?? `http://127.0.0.1:${stackEnv.API_PORT}`;
stackEnv.OPEN_VOD_DASHBOARD_URL =
  process.env.OPEN_VOD_DASHBOARD_URL ?? `http://127.0.0.1:${stackEnv.DASHBOARD_PORT}`;
stackEnv.OPEN_VOD_PLAYER_URL =
  process.env.OPEN_VOD_PLAYER_URL ?? `http://127.0.0.1:${stackEnv.PLAYER_PORT}`;
stackEnv.OPEN_VOD_S3_ENDPOINT =
  process.env.OPEN_VOD_S3_ENDPOINT ?? `http://127.0.0.1:${stackEnv.GARAGE_S3_PORT}`;
stackEnv.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT =
  process.env.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT ?? `http://127.0.0.1:${stackEnv.SEAWEEDFS_S3_PORT}`;
stackEnv.OPEN_VOD_GARAGE_ADMIN_URL =
  process.env.OPEN_VOD_GARAGE_ADMIN_URL ?? `http://127.0.0.1:${stackEnv.GARAGE_ADMIN_PORT}`;
stackEnv.OPEN_VOD_GARAGE_WEB_URL =
  process.env.OPEN_VOD_GARAGE_WEB_URL ?? `http://127.0.0.1:${stackEnv.GARAGE_WEB_PORT}`;
stackEnv.OPEN_VOD_DATABASE_URL =
  process.env.OPEN_VOD_DATABASE_URL ??
  `postgres://openvod:openvod@127.0.0.1:${stackEnv.POSTGRES_PORT}/openvod`;

const composeBaseArgs = [
  "compose",
  "-p",
  composeProject,
  "-f",
  "deploy/compose/docker-compose.yml",
  "-f",
  "deploy/compose/docker-compose.test.yml",
  "--profile",
  "local-s3",
  "--profile",
  "seaweedfs",
];

function runCompose(args: string[]): void {
  const result = spawnSync("docker", [...composeBaseArgs, ...args], {
    cwd: repoRoot,
    env: stackEnv,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed with status ${result.status ?? "unknown"}`);
  }
}

async function waitForHttp(url: string, expectedStatus = 200, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "unknown";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === expectedStatus) return;
      lastError = `status ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${url} (${lastError})`);
}

async function verifyGarageBuckets(): Promise<void> {
  const res = await fetch(`${stackEnv.OPEN_VOD_GARAGE_ADMIN_URL}/v1/bucket?list`, {
    headers: { Authorization: "Bearer dev-garage-admin-token" },
  });
  if (!res.ok) {
    throw new Error(`Garage admin API check failed with status ${res.status}`);
  }
  const buckets = (await res.json()) as Array<{ globalAliases?: string[] }>;
  const aliases = new Set(buckets.flatMap((b) => b.globalAliases ?? []));
  for (const required of ["open-vod-private", "open-vod-media"]) {
    if (!aliases.has(required)) {
      throw new Error(`Missing required Garage bucket "${required}"`);
    }
  }
}

async function waitForSeaweedfs(endpoint: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "unknown";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(endpoint);
      if (res.status < 500) return;
      lastError = `status ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for SeaweedFS S3 at ${endpoint} (${lastError})`);
}

async function verifyPlaywrightE2eSmoke(): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(stackEnv.OPEN_VOD_DASHBOARD_URL!, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "open-vod" }).waitFor();
    await page.getByText("API health: ok").waitFor({ timeout: 10_000 });

    await page.goto(stackEnv.OPEN_VOD_PLAYER_URL!, { waitUntil: "domcontentloaded" });
    await page.locator("#video").waitFor();

    if (pageErrors.length > 0) {
      throw new Error(`Playwright page errors: ${pageErrors.join("; ")}`);
    }
    console.log("Playwright E2E smoke check passed for dashboard and player.");
  } finally {
    await browser.close();
  }
}

function runCucumber(args: string[]): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(
      "pnpm",
      ["exec", "cucumber-js", "--config", "cucumber.mjs", ...args],
      {
        cwd: bddDir,
        stdio: "inherit",
        env: {
          ...stackEnv,
          NODE_OPTIONS: [stackEnv.NODE_OPTIONS, "--import tsx", "--conditions=development"]
            .filter(Boolean)
            .join(" "),
        },
      },
    );
    child.on("error", reject);
    child.on("exit", (code) => resolveExit(code ?? 1));
  });
}

let exitCode = 1;
try {
  runCompose(["up", "-d", "--build"]);
  await waitForHttp(`${stackEnv.OPEN_VOD_API_URL}/readyz`);
  await waitForHttp(stackEnv.OPEN_VOD_DASHBOARD_URL!);
  await waitForHttp(stackEnv.OPEN_VOD_PLAYER_URL!);
  await verifyGarageBuckets();
  await waitForSeaweedfs(stackEnv.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT!);

  if (cucumberArgs.length > 0) {
    exitCode = await runCucumber(cucumberArgs);
  } else {
    exitCode = 0;
  }

  if (exitCode === 0 && runE2eSmoke) {
    await verifyPlaywrightE2eSmoke();
  }
} finally {
  if (process.env.BDD_KEEP_STACK !== "1") {
    try {
      runCompose(["down", "-v"]);
    } catch (cleanupErr) {
      console.error("Failed to tear down test stack:", cleanupErr);
    }
  }
}

process.exit(exitCode);
