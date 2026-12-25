# Configuration

open-vod reads environment variables. With Docker Compose, put them in `deploy/compose/.env`; every variable of that file reaches the API and the worker. **Give both the same values.**

A wrong or missing value stops a service at start-up with a message that names the variable. An empty value means the default. Durations look like `15m`, `24h` or `7d`, sizes like `20GB` or `500GiB`.

## Required

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres, for example `postgres://user:password@host:5432/openvod` |
| `KEY_ENCRYPTION_KEY` | The master key that encrypts all content keys: 32 bytes as 64 hex characters or base64. Create it with `openssl rand -hex 32`. **No video plays without it**, so [keep a copy](backup-restore.md) |
| `S3_ENDPOINT` | Address of the object storage, as the servers reach it |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Credentials with read and write access to both buckets |
| `S3_BUCKET_PRIVATE` | Bucket for source files and clean renditions. Never make it public |
| `S3_BUCKET_MEDIA` | Bucket for encrypted segments, poster images and seek previews, which the CDN serves |
| `CDN_BASE_URL` | Public address of the media bucket. Optional only with `CDN_DRIVER=none` |

## Addresses

| Variable | Default | Meaning |
| --- | --- | --- |
| `PUBLIC_API_URL` | `http://localhost:3000` | The API as browsers reach it. Playlists and keys come from here |
| `PUBLIC_DASHBOARD_URL` | `http://localhost:5173` | The dashboard. Links to accept an invitation point here, and only pages from here may use the session cookie |
| `PUBLIC_PLAYER_URL` | `http://localhost:5174` | The player. Embed codes point here, and only pages from here may read keys |

## Storage

See [Storage](storage.md) for the values of common providers.

| Variable | Default | Meaning |
| --- | --- | --- |
| `STORAGE_DRIVER` | `s3` | The only driver so far |
| `S3_PUBLIC_ENDPOINT` | `S3_ENDPOINT` | The same storage as browsers reach it, for uploads. Needed when `S3_ENDPOINT` is an address inside your network |
| `S3_REGION` | `garage` | Region of the buckets; `auto` for R2 |
| `S3_FORCE_PATH_STYLE` | `false` (`true` in Compose) | `true` puts the bucket in the path instead of the host name. Self-hosted storage usually needs it |
| `S3_MANAGE_CORS` | `true` | Let the API write the [CORS rules](storage.md#cors) of both buckets when it starts |

## Delivery

| Variable | Default | Meaning |
| --- | --- | --- |
| `CDN_DRIVER` | `generic` | `generic`, `cloudflare`, `cloudfront`, `bunny` or `none`. See [CDN delivery](cdn.md) |
| `CDN_SIGNING` | `none` | Sign segment addresses, so that other sites cannot use your bandwidth: `hmac` with `cloudflare` and `generic`, `cloudfront`, or `bunny`. See [Signed addresses](cdn.md#signed-addresses) |
| `CDN_SIGNING_KEY` | | The secret for `hmac` (`openssl rand -hex 32`), the token authentication key of the Bunny pull zone, or the private key for CloudFront: a PEM file with `\n` for line breaks, or in base64 |
| `CDN_SIGNING_KEY_ID` | | ID of the public key at CloudFront |
| `CDN_ZONE_ID` | | For [removing deleted videos](cdn.md#deleted-videos): the zone ID at Cloudflare, or the distribution ID at CloudFront |
| `CDN_API_TOKEN` | | For the same: an API token of Cloudflare, or the API key of Bunny |

## Sign-in

| Variable | Default | Meaning |
| --- | --- | --- |
| `AUTH_PROVIDERS` | `local` | Comma-separated names of the ways to sign in. Each other name needs its own `AUTH_<NAME>_*` variables: see [Identity providers](identity-providers.md) |
| `AUTH_DISABLE_DEFAULT` | `false` | `true` turns off sign-in with email and password |
| `AUTH_RECHECK_INTERVAL` | `15m` | How often to ask a provider that issues refresh tokens whether somebody [may still sign in](identity-providers.md#signing-out-and-losing-access) |
| `SESSION_IDLE_TIMEOUT` | `24h` | Sign people out after this long without use |
| `SESSION_MAX_AGE` | `14d` | Sign people out this long after they signed in, whatever they did |
| `SMTP_URL` | | Mail server for password reset links, such as `smtps://user:password@mail.example.com` (port 465) or `smtp://user:password@mail.example.com:587`. Encode special characters in the password, such as `%40` for `@`. Without it, resets need the [command line](admin-guide.md#people-and-roles) |
| `SMTP_FROM` | | Sender of these mails, such as `open-vod <vod@example.com>` |
| `AUDIT_LOG_RETENTION` | `365d` | Keep entries of the [audit log](admin-guide.md#audit-log) for this long |

## Uploads and videos

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_UPLOAD_SIZE` | `500GiB` | Largest source file |
| `UPLOAD_EXPIRES_AFTER` | `7d` | Give up on an upload that nobody continued for this long, and delete its parts |
| `TUS_ENABLED` | `false` | Accept uploads with the [TUS protocol](api.md#uploads-with-tus) at `/tus`. The bytes then pass through the API |
| `MAX_VIDEO_DURATION_SECONDS` | `14400` | Longest video, 4 hours by default |
| `DELETED_VIDEO_RETENTION` | `7d` | Keep the files of a deleted video for this long |

## Processing

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRANSCODER` | `ffmpeg` | `ffmpeg` encodes on the processor, `ffmpeg-nvenc` on an [NVIDIA graphics card](self-hosting.md#nvidia-graphics-cards) |
| `TRANSCODE_PRESET` | `veryfast` | x264 preset, from `ultrafast` to `veryslow`. Slower makes smaller files. NVENC gets the closest of its own, `p1` to `p7` |
| `ENCODING_CHUNK_SECONDS` | `0` | Cuts longer sources into chunks of this length, which [several workers](self-hosting.md#more-workers) encode at the same time. `0` turns it off |
| `EARLY_PLAYBACK_MIN_SECONDS` | `60` | A new video of at least this length gets its lowest rendition first, so viewers can start before the others are encoded. This costs a second pass over the source. `0` encodes everything together |
| `WORKER_CONCURRENCY` | `1` | Jobs a worker runs at the same time. FFmpeg uses all cores for one job, so raise this only on large machines |
| `WORKER_POLL_INTERVAL_SECONDS` | `2` | How often a worker looks for new jobs |
| `WORKER_IDLE_EXIT_SECONDS` | `0` | Ends a worker that had nothing to do for this long, for workers that something starts when there is work. `0` keeps it running |
| `WORKER_HEALTH_PORT` | `0` (`3001` in Compose) | Port of the worker's `/healthz`; `0` turns it off |

## Playback protection

| Variable | Default | Meaning |
| --- | --- | --- |
| `PLAYBACK_SESSION_MAX_TTL` | `24h` | Longest life of a playback session, whatever its token says |
| `KEY_REQUESTS_PER_MINUTE` | `60` | Key requests one session may make per minute |
| `KEY_ROTATION_SEGMENTS` | `0` | Use a new key after this many segments of 6 seconds; `0` uses one key per video. Applies to videos packaged from then on |

## Network

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRUSTED_PROXIES` | `private` | Proxies whose `X-Forwarded-For` the API believes: `private` for all private addresses, `none`, or a list of addresses and CIDR ranges. Combine them with commas, for example `private,203.0.113.0/24` |
| `ALLOWED_PRIVATE_HOSTS` | | Hosts in your own network that [webhooks](webhooks.md#addresses-in-your-own-network) and videos from an address may reach, separated by commas |
| `PORT` | `3000` | Port of the API |

## Only for Docker Compose

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_PORT`, `DASHBOARD_PORT`, `PLAYER_PORT` | `3000`, `5173`, `5174` | Ports on this machine. `127.0.0.1:3000` keeps a port off the network |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | `openvod` | Account of the Postgres that Compose starts. A change after the first start does not reach the existing database |
| `POSTGRES_PORT` | `5432` | Postgres, on this machine only |
| `GARAGE_S3_PORT`, `GARAGE_WEB_PORT`, `GARAGE_ADMIN_PORT` | `3900`, `3902`, `3903` | Ports of Garage |
| `GARAGE_ADMIN_TOKEN` | an example | Password of Garage's admin API |

The dashboard and player containers read `PUBLIC_API_URL`, and `API_INTERNAL_URL` (`http://api:3000`) for the way to the API inside the network.

## Command line

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPEN_VOD_API_URL` | `http://localhost:3000` | API for `import` and `repackage`. Already set in the API container |
| `OPEN_VOD_API_KEY` | | API key with full access, for the same commands |
| `OPEN_VOD_STORAGE_NETWORK` | `public` | `internal` uploads through `S3_ENDPOINT` instead of `S3_PUBLIC_ENDPOINT`. Set in the API container |
