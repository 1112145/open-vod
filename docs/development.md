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

## Option 2: Services on your machine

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

### BDD tests

They need FFmpeg on your machine. [`bdd/README.md`](../bdd/README.md) says how to run them and how they work.

### Storage tests against the cloud

[`storage.feature`](../bdd/features/delivery/storage.feature) also runs against Cloudflare R2 and AWS S3 when these variables are set, once with the prefix `S3_CONTRACT_R2_` and once with `S3_CONTRACT_AWS_`: `ENDPOINT`, `REGION`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, `BUCKET_PRIVATE`, `BUCKET_MEDIA`, and optionally `FORCE_PATH_STYLE`. `S3_CONTRACT_REQUIRE_ALL=true` fails instead of skipping when they are missing.

## Dashboard components

The dashboard is made of [shadcn-vue](https://www.shadcn-vue.com) components. Their code is in this repository, in [`apps/dashboard/src/components/ui`](../apps/dashboard/src/components/ui). Use them before you write markup and classes of your own. To add one:

```sh
cd apps/dashboard
pnpm dlx shadcn-vue@latest add tabs
```

When it asks, do not let it replace the components that are already there. These differ from the original:

- `Button` has a `type`. It is `button` unless you say otherwise, so that no button submits a form by accident.
- `AlertDialogContent` lies above every other dialog. It asks questions about what is in them.
- `CardTitle` is a heading.
- `NativeSelect` has less padding, because the original cuts off the bottom of the letters, and a darker arrow.

### Texts and languages

Write every text of the dashboard as `t("Save chapters")`, and one with elements in it as `<Phrase text="Use {name}.">` with a slot `name`. The English text is the key. Add the Vietnamese one to [`messages.vi.ts`](../apps/dashboard/src/lib/messages.vi.ts); the type check fails while it is missing. Errors of the API are translated by their code, in the same file. The player has its texts in [`i18n.ts`](../apps/player/src/i18n.ts).

In the template, do not write `//` in an attribute of a component, such as `placeholder="https://learn.example.com"`. The type check takes the rest of the line for a comment and then reports errors in other places. Put the text in a constant.

## API changes

[`apps/api/src/contract`](../apps/api/src/contract) says what the API reads and sends. The routes check requests with it. After a change, run

```sh
pnpm generate
```

It writes `docs/openapi.json`, `docs/api-reference.md` and the types and methods of the SDK. Unit tests fail when a route is missing there or a generated file is old, and every BDD scenario compares the answers of the API with the document.

## Database changes

Add a numbered file to `packages/core/src/db/migrations`. Never change one that was released. A migration must also work with the code of the release before it, because old containers keep running during an upgrade: add first, remove one release later.
