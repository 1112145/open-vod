import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setWorldConstructor } from "@cucumber/cucumber";
import type { Browser, BrowserContext, Page } from "playwright";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export interface LastHttpResponse {
  status: number;
  body: string;
  headers: Headers;
}

export class OpenVodWorld {
  apiUrl = process.env.OPEN_VOD_API_URL ?? "http://127.0.0.1:3000";
  dashboardUrl = process.env.OPEN_VOD_DASHBOARD_URL ?? "http://127.0.0.1:5173";
  playerUrl = process.env.OPEN_VOD_PLAYER_URL ?? "http://127.0.0.1:5174";
  databaseUrl =
    process.env.OPEN_VOD_DATABASE_URL ??
    "postgres://openvod:openvod@127.0.0.1:5432/openvod";
  s3Endpoint = process.env.OPEN_VOD_S3_ENDPOINT ?? "http://127.0.0.1:3900";
  garageAdminUrl =
    process.env.OPEN_VOD_GARAGE_ADMIN_URL ?? "http://127.0.0.1:3903";
  composeProject = process.env.OPEN_VOD_COMPOSE_PROJECT ?? "open-vod-bdd";

  lastResponse?: LastHttpResponse;
  postgresStopped = false;

  browser?: Browser;
  context?: BrowserContext;
  page?: Page;
  pageErrors: string[] = [];

  runCompose(args: string[]): void {
    const result = spawnSync(
      "docker",
      [
        "compose",
        "-p",
        this.composeProject,
        "-f",
        "deploy/compose/docker-compose.yml",
        "-f",
        "deploy/compose/docker-compose.test.yml",
        "--profile",
        "local-s3",
        ...args,
      ],
      {
        cwd: repoRoot,
        stdio: "pipe",
        encoding: "utf8",
      },
    );
    if (result.status !== 0) {
      throw new Error(
        `docker compose ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
  }

  async waitForReady(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${this.apiUrl}/readyz`);
        if (res.status === 200) return;
      } catch {
        // Retry until ready
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`API did not become ready at ${this.apiUrl}/readyz`);
  }
}

setWorldConstructor(OpenVodWorld);
