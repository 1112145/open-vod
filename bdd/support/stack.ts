import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const bddDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = resolve(bddDir, "..");

/** The master key and storage credentials of the test stack, the same as in .env.example. */
export const TEST_MASTER_KEY = "0123456789abcdef".repeat(4);
export const TEST_S3_ACCESS_KEY_ID = "GK000000000000000000000001";
export const TEST_S3_SECRET_ACCESS_KEY = "0".repeat(64);

const PORTS = {
  POSTGRES_PORT: "15432",
  GARAGE_S3_PORT: "13900",
  GARAGE_WEB_PORT: "13902",
  GARAGE_ADMIN_PORT: "13903",
  SEAWEEDFS_S3_PORT: "18333",
  API_PORT: "13000",
  DASHBOARD_PORT: "15173",
  PLAYER_PORT: "15174",
  KEYCLOAK_PORT: "18080",
  AUTHENTIK_PORT: "19000",
} as const;

export interface StackEnv extends NodeJS.ProcessEnv, Record<keyof typeof PORTS, string> {
  OPEN_VOD_COMPOSE_PROJECT: string;
  OPEN_VOD_API_URL: string;
  OPEN_VOD_DASHBOARD_URL: string;
  OPEN_VOD_PLAYER_URL: string;
  OPEN_VOD_S3_ENDPOINT: string;
  OPEN_VOD_MEDIA_URL: string;
  OPEN_VOD_SEAWEEDFS_S3_ENDPOINT: string;
  OPEN_VOD_GARAGE_ADMIN_URL: string;
  OPEN_VOD_GARAGE_WEB_URL: string;
  OPEN_VOD_DATABASE_URL: string;
}

/**
 * Where the test stack listens. Compose, the scenarios and the runner all read this, so running
 * Cucumber against a kept stack uses the same ports. Browsers need "localhost", not 127.0.0.1:
 * the addresses must equal the PUBLIC_* settings of the containers.
 */
export function stackEnv(source: NodeJS.ProcessEnv = process.env): StackEnv {
  const ports = Object.fromEntries(
    Object.entries(PORTS).map(([name, fallback]) => [name, source[name] ?? fallback]),
  ) as Record<keyof typeof PORTS, string>;
  const at = (port: string): string => `http://localhost:${port}`;
  return {
    ...source,
    ...ports,
    OPEN_VOD_COMPOSE_PROJECT: source.OPEN_VOD_COMPOSE_PROJECT ?? "open-vod-bdd",
    OPEN_VOD_API_URL: source.OPEN_VOD_API_URL ?? at(ports.API_PORT),
    OPEN_VOD_DASHBOARD_URL: source.OPEN_VOD_DASHBOARD_URL ?? at(ports.DASHBOARD_PORT),
    OPEN_VOD_PLAYER_URL: source.OPEN_VOD_PLAYER_URL ?? at(ports.PLAYER_PORT),
    OPEN_VOD_S3_ENDPOINT: source.OPEN_VOD_S3_ENDPOINT ?? at(ports.GARAGE_S3_PORT),
    OPEN_VOD_MEDIA_URL: source.OPEN_VOD_MEDIA_URL ?? at(ports.GARAGE_WEB_PORT),
    OPEN_VOD_SEAWEEDFS_S3_ENDPOINT:
      source.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT ?? at(ports.SEAWEEDFS_S3_PORT),
    OPEN_VOD_GARAGE_ADMIN_URL: source.OPEN_VOD_GARAGE_ADMIN_URL ?? at(ports.GARAGE_ADMIN_PORT),
    OPEN_VOD_GARAGE_WEB_URL: source.OPEN_VOD_GARAGE_WEB_URL ?? at(ports.GARAGE_WEB_PORT),
    OPEN_VOD_DATABASE_URL:
      source.OPEN_VOD_DATABASE_URL ??
      `postgres://openvod:openvod@localhost:${ports.POSTGRES_PORT}/openvod`,
  };
}

/** Settings of an API or worker that runs outside Compose and uses the services of this stack. */
export function appEnv(stack: StackEnv) {
  return {
    DATABASE_URL: stack.OPEN_VOD_DATABASE_URL,
    KEY_ENCRYPTION_KEY: TEST_MASTER_KEY,
    STORAGE_DRIVER: "s3",
    S3_ENDPOINT: stack.OPEN_VOD_S3_ENDPOINT,
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: TEST_S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: TEST_S3_SECRET_ACCESS_KEY,
    S3_BUCKET_PRIVATE: "open-vod-private",
    S3_BUCKET_MEDIA: "open-vod-media",
    S3_FORCE_PATH_STYLE: "true",
    CDN_DRIVER: "generic",
    CDN_BASE_URL: stack.OPEN_VOD_MEDIA_URL,
    PUBLIC_API_URL: stack.OPEN_VOD_API_URL,
    PUBLIC_DASHBOARD_URL: stack.OPEN_VOD_DASHBOARD_URL,
    PUBLIC_PLAYER_URL: stack.OPEN_VOD_PLAYER_URL,
    AUTH_PROVIDERS: "local",
    AUTH_DISABLE_DEFAULT: "false",
  };
}

/** Arguments that select the test stack of `docker compose`. */
export function composeArgs(project: string): string[] {
  return [
    "compose",
    "-p",
    project,
    "-f",
    "deploy/compose/docker-compose.yml",
    "-f",
    "deploy/compose/docker-compose.test.yml",
    "--profile",
    "local-s3",
    "--profile",
    "seaweedfs",
  ];
}

/**
 * Runs `docker` and returns what it printed. Never blocks the process: connections that the API
 * closes in the meantime would otherwise be used again and fail.
 */
export function runDocker(
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string = repoRoot,
  input?: string,
): Promise<string> {
  return new Promise((done, reject) => {
    const options = { cwd, env, maxBuffer: 256 * 1024 * 1024 };
    const child = execFile("docker", args, options, (error, stdout, stderr) => {
      if (error) reject(new Error(`docker ${args.join(" ")} failed: ${stderr || stdout}`));
      else done(stdout);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}
