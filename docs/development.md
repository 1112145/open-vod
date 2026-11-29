# Local development

## Prerequisites

- Docker and Docker Compose (`v2.24+`, with `compose up --watch` support)
- Node.js `>=22.12.0` and `pnpm` `11.x` (for running tests/typechecks or host-native dev)

First, copy the example environment file:

```sh
cp deploy/compose/.env.example deploy/compose/.env
```

## Option 1: Docker Compose with live reload (Recommended)

This runs every service (`api`, `worker`, `dashboard`, `player`, `postgres`, `garage`) inside the same multi-stage `Dockerfile`s used for production builds (`target: dev`), with automatic file syncing and HMR/process reload:

```sh
pnpm dev:docker
```

Equivalent command:

```sh
docker compose \
  -f deploy/compose/docker-compose.yml \
  -f deploy/compose/docker-compose.dev.yml \
  --profile local-s3 \
  up --build --watch
```

How live reload works:
- **API (`http://localhost:3000`) & Worker**: run `tsx watch --conditions=development`. Edits in `apps/api/src`, `apps/worker/src`, and `packages/core/src` sync directly into the container and restart the Node process immediately.
- **Dashboard (`http://localhost:5173`) & Player (`http://localhost:5174`)**: run Vite HMR (`--host 0.0.0.0`). Edits in `apps/dashboard/src`, `apps/player/src`, `packages/sdk-js/src`, and `packages/embed-sdk/src` hot-reload in the browser.
- **Local S3 (`garage` + `garage-init`)**: `--profile local-s3` starts Garage and automatically configures the layout, dev S3 key, and `open-vod-private` / `open-vod-media` buckets.
- **Dependencies & Dockerfiles**: changes to `package.json`, `pnpm-lock.yaml`, or a service's `Dockerfile` automatically trigger a container image rebuild.

Why this is preferred over host process managers (such as `pm2`):
- Matches the production Linux container environment (Node.js 22, FFmpeg in `worker`, internal Docker networking between `api`, `postgres`, and `garage`).
- Zero drift between local development and `docker compose up --build` production images.

## Option 2: Hybrid host-native dev

If you prefer running Node/Vite directly on your host machine while keeping dependencies in containers:

1. Start Postgres and Garage:
   ```sh
   pnpm dev:deps
   ```
2. Export environment variables (pointing `DATABASE_URL` and `S3_ENDPOINT` to `localhost`), apply database migrations, then start all watchers via Turborepo:
   ```sh
   pnpm migrate
   pnpm dev
   ```

## Testing and verification

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

### BDD tests (Cucumber.js + Playwright)

Install the Playwright browser binary once:

```sh
pnpm --filter @open-vod/bdd run install:browsers
```

Run BDD specs against an isolated Docker Compose test stack (Postgres, Garage + SeaweedFS with `open-vod-private` & `open-vod-media`, API, worker, dashboard, player):

```sh
pnpm test:bdd:stack -- --tags "@v0.1 and not @e2e" --name "^(Health and readiness|Metrics for monitoring|Segment URLs use the configured CDN|Switching CDN only takes a restart|The Cloudflare driver only accepts R2 as origin|The storage contract passes on every supported provider|Path-style addressing for self-hosted storage|The private bucket is never public|A missing setting stops the service at start-up)$" --e2e-smoke
```

To also execute the external cloud storage contract scenarios in `bdd/features/delivery/storage.feature` against Cloudflare R2 and AWS S3, provide `S3_CONTRACT_R2_*` and `S3_CONTRACT_AWS_*` (`ENDPOINT`, `REGION`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, `BUCKET_PRIVATE`, `BUCKET_MEDIA`, and optional `FORCE_PATH_STYLE`), and set `S3_CONTRACT_REQUIRE_ALL=true` to fail instead of skipping when credentials are absent.

Or run `cucumber-js` directly against an already running stack (filtering by milestone/tags):

```sh
pnpm test:bdd -- --tags "@v0.1 and not @e2e"
```

To verify the production Docker build locally:

```sh
docker compose -f deploy/compose/docker-compose.yml --profile local-s3 up --build
```

See [CDN delivery configuration](cdn.md) for configuring `none`, `cloudflare` (including the R2 origin rule and Cloudflare Cache Rule), and `generic` CDN drivers.
