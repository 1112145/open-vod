import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import type { AppEnv } from "./env.js";

const TIMEOUT_MS = 30_000;
/** CloudFront works on 15 paths with a wildcard at a time; the others accept more. */
export const MAX_PURGE_FOLDERS = 15;

/** Makes a CDN forget everything below the given folders, which are full URLs that end in "/". */
export type PurgeFolders = (folderUrls: readonly string[]) => Promise<void>;

type PurgeEnv = Pick<
  AppEnv,
  | "CDN_DRIVER"
  | "CDN_ZONE_ID"
  | "CDN_API_TOKEN"
  | "CDN_API_URL"
  | "S3_ACCESS_KEY_ID"
  | "S3_SECRET_ACCESS_KEY"
>;

async function post(what: string, url: string, init: RequestInit): Promise<void> {
  const response = await fetch(url, {
    ...init,
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${what} answered ${response.status}: ${body.slice(0, 300)}`);
}

function purgeCloudflare(api: string, zoneId: string, token: string): PurgeFolders {
  return (folders) =>
    post("Cloudflare", `${api}/zones/${encodeURIComponent(zoneId)}/purge_cache`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: folders.map((url) => url.replace(/^https?:\/\//, "")) }),
    });
}

function purgeBunny(api: string, token: string): PurgeFolders {
  return async (folders) => {
    for (const folder of folders) {
      const query = new URLSearchParams({ url: `${folder}*`, async: "true" });
      await post("Bunny", `${api}/purge?${query}`, { headers: { AccessKey: token } });
    }
  };
}

function purgeCloudFront(client: CloudFrontClient, distributionId: string): PurgeFolders {
  return async (folders) => {
    const paths = folders.map((url) => `${new URL(url).pathname}*`);
    await client.send(
      new CreateInvalidationCommand({
        DistributionId: distributionId,
        InvalidationBatch: {
          CallerReference: `open-vod-${Date.now()}-${paths[0]}`,
          Paths: { Quantity: paths.length, Items: paths },
        },
      }),
      { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
    );
  };
}

/** Null when the CDN has no purge API, or when the operator did not give access to it. */
export function createCdnPurge(env: PurgeEnv): PurgeFolders | null {
  const { CDN_DRIVER: driver, CDN_ZONE_ID: zone, CDN_API_TOKEN: token, CDN_API_URL: api } = env;
  if (driver === "cloudflare" && zone && token) {
    return purgeCloudflare(api ?? "https://api.cloudflare.com/client/v4", zone, token);
  }
  if (driver === "bunny" && token) return purgeBunny(api ?? "https://api.bunny.net", token);
  if (driver === "cloudfront" && zone) {
    const client = new CloudFrontClient({
      // CloudFront is a global service that signs requests for this region.
      region: "us-east-1",
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      ...(api ? { endpoint: api } : {}),
    });
    return purgeCloudFront(client, zone);
  }
  return null;
}
