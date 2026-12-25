# Self-hosting

open-vod needs an amd64 or arm64 machine with Docker and Compose 2.24 or newer, Postgres 16 and an S3-compatible object storage. The Compose file in [`deploy/compose`](../deploy/compose) brings Postgres, and Garage as storage if you want it.

## Quickstart

```sh
git clone https://github.com/1112145/open-vod.git
cd open-vod/deploy/compose
cp .env.example .env
docker compose --profile local-s3 up -d --build
docker compose exec api open-vod create-owner you@example.com
```

Open the link that the last command prints and choose a password. Then:

1. Upload a video on the **Videos** page. When its status is **Ready**, open it to preview it.
2. In **Settings**, add the address of the site that will show the player, for example `http://localhost:8080`.
3. Follow [Embedding](embedding.md) to put the video on that site.

| Service | Address |
| --- | --- |
| Dashboard | http://localhost:5173 |
| API | http://localhost:3000 |
| Player | http://localhost:5174 |

These settings only work on this computer. The API and the worker refuse to start when an address is public and a secret is still the one from `.env.example`.

## Going public

### 1. Addresses

Give the API, the dashboard and the player a host name each. Browsers keep different hosts apart, so a problem in the player cannot reach the dashboard.

```sh
PUBLIC_API_URL=https://api.vod.example.com
PUBLIC_DASHBOARD_URL=https://admin.vod.example.com
PUBLIC_PLAYER_URL=https://player.vod.example.com
```

HTTPS is required: browsers do not send the dashboard's session cookie over plain HTTP, except to localhost.

### 2. Secrets

```sh
openssl rand -hex 32   # KEY_ENCRYPTION_KEY
openssl rand -hex 32   # GARAGE_ADMIN_TOKEN, if you use Garage
openssl rand -hex 16   # the Postgres password, here and in DATABASE_URL
```

`KEY_ENCRYPTION_KEY` encrypts the content key of every video. Without it no video plays again, so store a copy outside the server **before** you upload anything, and not next to your database backups. See [Backup and restore](backup-restore.md).

### 3. Storage and CDN

Pick a [storage](storage.md) and a [CDN](cdn.md). With managed storage, leave out `--profile local-s3`.

### 4. A reverse proxy with HTTPS

Any proxy works. With [Caddy](https://caddyserver.com), which gets the certificates by itself:

```caddyfile
api.vod.example.com {
	# Metrics are for your own network only.
	respond /metrics 404
	reverse_proxy 127.0.0.1:3000
}

admin.vod.example.com {
	reverse_proxy 127.0.0.1:5173
}

player.vod.example.com {
	reverse_proxy 127.0.0.1:5174
}

# Only with the Garage of the Compose file:
s3.vod.example.com {
	reverse_proxy 127.0.0.1:3900
}

media.vod.example.com {
	reverse_proxy 127.0.0.1:3902
}
```

With Garage, also set `S3_PUBLIC_ENDPOINT=https://s3.vod.example.com` and `CDN_BASE_URL=https://media.vod.example.com`.

Browsers upload straight to Garage, in parts of 16 MiB or more. The proxy must accept requests of that size, and must not end one that takes longer than a minute, as it does on a slow connection. Caddy needs no setting for this, but others do:

- **nginx:** `client_max_body_size 0;`
- **Traefik:** `--entryPoints.<name>.transport.respondingTimeouts.readTimeout=0`. The default of 60 seconds ends slow uploads with status 504.

Docker publishes ports past most host firewalls. Let the services listen on this machine only:

```sh
API_PORT=127.0.0.1:3000
DASHBOARD_PORT=127.0.0.1:5173
PLAYER_PORT=127.0.0.1:5174
GARAGE_S3_PORT=127.0.0.1:3900
GARAGE_WEB_PORT=127.0.0.1:3902
```

The proxy has to pass on the client's address in `X-Forwarded-For`, as Caddy does. The API believes this header when it comes from a private address. When another proxy sits in front, such as Cloudflare with the orange cloud, add its ranges to [`TRUSTED_PROXIES`](configuration.md#network) and tell your own proxy to trust them too. Otherwise all visitors seem to share one address, and a few wrong passwords lock everyone out for 15 minutes.

### 5. Start and check

```sh
docker compose up -d --build           # add --profile local-s3 for Garage
curl https://api.vod.example.com/readyz
docker compose exec api open-vod create-owner you@example.com
```

Then set up [backups](backup-restore.md) and [monitoring](monitoring.md). [Running it in production](production.md) has a checklist.

## Size of the server

Encoding decides it. Everything else is small: the API answers playlist and key requests, and viewers get the video itself from the CDN.

- **CPU.** Measure your own machine with a benchmark that encodes like the worker does:

  ```sh
  docker compose run --rm --no-deps worker node apps/worker/dist/benchmark.js
  ```

  It prints how many minutes of video one worker encodes per minute. `TRANSCODE_PRESET` trades speed for file size.
- **Disk of the worker.** A job keeps the source file and its renditions in `/tmp` while it runs. Have free at least twice the size of your largest source file, times `WORKER_CONCURRENCY`.
- **Object storage.** open-vod keeps three things per video: the source file, the clean renditions, from which it can be packaged again without encoding, and the encrypted segments. An hour of 1080p video takes up to about 4.5 GB for each of the last two, and usually much less.

## More workers

Workers share the queue in Postgres, so you can start as many as you like:

```sh
docker compose up -d --scale worker=3
```

A worker on another machine needs the same `.env`, with addresses of Postgres and the storage that it can reach. It opens no port to the outside.

Each worker takes a video of its own, so more of them do not make one video faster. For long videos you can change that:

```sh
ENCODING_CHUNK_SECONDS=300
```

A source of more than one and a half times this length is then cut into chunks, and every worker that is free encodes some of them. The result has the same frames, keyframes and sound as without chunks. If a worker stops, another one takes over its chunk, and the chunks that were finished are kept. The chunks go through your storage, about as many bytes as the renditions have. With a single worker, leave this off.

## NVIDIA graphics cards

A worker can encode on an NVIDIA graphics card (NVENC) instead of the processor. The host needs the NVIDIA driver and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). Then add one more Compose file:

```sh
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
```

It sets `TRANSCODER=ffmpeg-nvenc`. A worker that cannot use the card says so and stops, instead of failing with the first video.

- The qualities, their bitrate limits and the keyframes are the same as on the processor. For the same picture quality, NVENC usually needs a bit more data.
- Only encoding moves to the card. Reading the source and scaling stay on the processor, so a fast card can still wait for a slow processor.
- Measure your card with the benchmark, which uses the same settings as the worker:

  ```sh
  docker compose -f docker-compose.yml -f docker-compose.gpu.yml run --rm --no-deps worker node apps/worker/dist/benchmark.js
  ```

- Workers with and without a card can share a queue. Only the [chunks](#more-workers) of one video always come from the same kind.

## Upgrades

Back up the database first, then:

```sh
git pull
docker compose build
docker compose run --rm migrate
docker compose up -d
```

The database changes of a release also work with the containers of the release before it, so viewers can keep watching between the last two steps. A job that was running on a replaced worker starts again on the new one.

`docker compose run --rm api open-vod migrate --status` shows which changes are pending.
