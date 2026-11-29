# CDN Delivery Drivers

`open-vod` generates HLS playlists dynamically per playback session on the API server, while encrypted MPEG-TS segments and poster images are served directly from object storage or a CDN. Because packaged playlist templates store relative segment paths instead of hardcoded CDN hostnames, switching `CDN_DRIVER` or `CDN_BASE_URL` only requires restarting the API—no repackaging is needed.

## Supported v0.1 Drivers

### `generic` (default)

Works with any S3-compatible origin (AWS S3, Garage, SeaweedFS, Backblaze B2, Cloudflare R2) behind any HTTP CDN or reverse proxy.

- `CDN_DRIVER=generic`
- `CDN_BASE_URL=https://cdn.example.net` (required)

### `cloudflare`

Uses Cloudflare CDN in front of a **Cloudflare R2** media bucket.

- `CDN_DRIVER=cloudflare`
- `CDN_BASE_URL=https://media.example.com` (required; your custom domain attached to the R2 media bucket)
- `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` (also supports `.eu.r2.cloudflarestorage.com` and `.fedramp.r2.cloudflarestorage.com`)

> **Origin enforcement:** Cloudflare's CDN terms only allow video stored on Cloudflare. The API and worker validate `S3_ENDPOINT` at startup and refuse to boot with `CDN_DRIVER=cloudflare` if `S3_ENDPOINT` points to any provider other than Cloudflare R2.

#### Cloudflare Cache Rule for the Media Host

Cloudflare does not cache `.ts` MPEG-TS segments by default. Add a **Cache Rule** scoped **only** to your media hostname (never your API hostname, because session playlists and AES-128 keys must stay `Cache-Control: no-store`):

1. In the Cloudflare dashboard for your zone, open **Caching → Cache Rules → Create rule**.
2. **Rule name**: `Cache open-vod media segments`
3. **When incoming requests match**:
   - Expression: `(http.host eq "media.example.com")` (replace with your `CDN_BASE_URL` hostname)
4. **Cache eligibility**: `Eligible for cache`
5. **Edge TTL**: `Use cache-control header if present, bypass cache if not`
   - Packaged segments are uploaded with `Cache-Control: public, max-age=31536000, immutable`.
6. **Browser TTL**: `Respect origin`

Also configure a CORS policy on the R2 media bucket allowing `GET` and `HEAD` requests from your player origin (for example `https://player.example.com`).

### `none`

Serves segments and images directly from object storage without a CDN layer (useful for local development or private/internal networks).

- `CDN_DRIVER=none`
- `CDN_BASE_URL` is optional:
  - When set (for example `http://localhost:3902` for Garage's web endpoint), segment URLs use `CDN_BASE_URL`.
  - When omitted or empty, segment URLs fall back directly to the S3 media bucket URL derived from `S3_ENDPOINT`, `S3_BUCKET_MEDIA`, and `S3_FORCE_PATH_STYLE`.

## Switching CDNs

1. Update `CDN_DRIVER` and `CDN_BASE_URL` in your environment configuration (and ensure `S3_ENDPOINT` points to Cloudflare R2 if enabling `cloudflare`).
2. Restart the API container/process.
3. All new playback sessions immediately receive segment URLs for the new CDN without re-encoding or repackaging existing videos.
