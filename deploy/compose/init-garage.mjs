// Initializes local Garage single-node layout, S3 access key, and required buckets.

const baseUrl = process.env.GARAGE_ADMIN_URL ?? "http://garage:3903";
const adminToken = process.env.GARAGE_ADMIN_TOKEN ?? "dev-garage-admin-token";
const accessKeyId = process.env.S3_ACCESS_KEY_ID ?? "GK000000000000000000000001";
const secretAccessKey =
  process.env.S3_SECRET_ACCESS_KEY ??
  "0000000000000000000000000000000000000000000000000000000000000000";
const privateBucket = process.env.S3_BUCKET_PRIVATE ?? "open-vod-private";
const mediaBucket = process.env.S3_BUCKET_MEDIA ?? "open-vod-media";
// Garage picks the bucket of a web request by its host name, so the media bucket also gets the
// host of CDN_BASE_URL as a name.
const mediaHost = new URL(process.env.CDN_BASE_URL || "http://localhost:3902").hostname;

const headers = {
  Authorization: `Bearer ${adminToken}`,
  "Content-Type": "application/json",
};

async function request(method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: res.status, data };
}

async function waitForGarage() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const res = await request("GET", "/v1/status");
      if (res.status === 200 && res.data?.node) {
        return res.data.node;
      }
    } catch {
      // Garage is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Timed out waiting for Garage admin API");
}

async function ensureLayout(nodeId) {
  const layout = await request("GET", "/v1/layout");
  if (layout.status !== 200) {
    throw new Error(`Failed to fetch layout: ${layout.status}`);
  }
  if (Array.isArray(layout.data.roles) && layout.data.roles.length > 0) {
    return;
  }
  const stage = await request("POST", "/v1/layout", [
    { id: nodeId, zone: "dc1", capacity: 1073741824, tags: ["dev"] },
  ]);
  if (stage.status !== 200) {
    throw new Error(`Failed to stage layout: ${stage.status}`);
  }
  const apply = await request("POST", "/v1/layout/apply", {
    version: layout.data.version + 1,
  });
  if (apply.status !== 200) {
    throw new Error(`Failed to apply layout: ${apply.status}`);
  }
}

async function ensureKey() {
  const existing = await request("GET", `/v1/key?id=${encodeURIComponent(accessKeyId)}`);
  if (existing.status === 200) {
    return;
  }
  const created = await request("POST", "/v1/key/import", {
    accessKeyId,
    secretAccessKey,
    name: "open-vod-dev",
  });
  if (created.status !== 200) {
    throw new Error(`Failed to import S3 key: ${created.status} ${JSON.stringify(created.data)}`);
  }
}

async function ensureBucket(alias, isPublicWebsite) {
  const existing = await request(
    "GET",
    `/v1/bucket?globalAlias=${encodeURIComponent(alias)}`,
  );
  let bucket = existing.status === 200 ? existing.data : null;

  if (!bucket) {
    const created = await request("POST", "/v1/bucket", { globalAlias: alias });
    if (created.status !== 200) {
      throw new Error(`Failed to create bucket ${alias}: ${created.status}`);
    }
    bucket = created.data;
  }

  const allow = await request("POST", "/v1/bucket/allow", {
    bucketId: bucket.id,
    accessKeyId,
    permissions: { read: true, write: true, owner: true },
  });
  if (allow.status !== 200) {
    throw new Error(`Failed to grant key permissions on ${alias}: ${allow.status}`);
  }

  if (isPublicWebsite && !bucket.websiteAccess) {
    const site = await request("PUT", `/v1/bucket?id=${encodeURIComponent(bucket.id)}`, {
      websiteAccess: {
        enabled: true,
        indexDocument: "index.html",
        errorDocument: null,
      },
    });
    if (site.status !== 200) {
      throw new Error(`Failed to enable website access on ${alias}: ${site.status}`);
    }
  }
}

async function ensureAlias(bucketAlias, alias) {
  const existing = await request("GET", `/v1/bucket?globalAlias=${encodeURIComponent(alias)}`);
  if (existing.status === 200) return;
  const bucket = await request("GET", `/v1/bucket?globalAlias=${encodeURIComponent(bucketAlias)}`);
  const query = new URLSearchParams({ id: bucket.data.id, alias });
  const added = await request("PUT", `/v1/bucket/alias/global?${query}`);
  if (added.status !== 200) {
    throw new Error(`Failed to add the name ${alias} to ${bucketAlias}: ${added.status}`);
  }
}

const nodeId = await waitForGarage();
await ensureLayout(nodeId);
await ensureKey();
await ensureBucket(privateBucket, false);
await ensureBucket(mediaBucket, true);
await ensureAlias(mediaBucket, mediaHost);

console.log(
  `Garage initialized: node=${nodeId.slice(0, 12)}, key=${accessKeyId}, buckets=[${privateBucket}, ${mediaBucket}]`,
);
