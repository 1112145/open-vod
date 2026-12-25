# open-vod

Self-hosted, open-source video platform: upload, manage, transcode, AES-128 encrypted HLS, any S3-compatible storage, any CDN, and an embeddable player. Think of the core of Bunny Stream, running on your own infrastructure.

> **Status: v0.1 in preparation.** One library works from upload to protected playback. The API may still change, and nobody has reviewed the security from outside yet. Do not rely on it alone for valuable content.

## Quickstart

You need Docker with Compose 2.24 or newer.

```sh
git clone https://github.com/1112145/open-vod.git
cd open-vod/deploy/compose
cp .env.example .env
docker compose --profile local-s3 up -d --build
docker compose exec api open-vod create-owner you@example.com
```

Open the link it prints, choose a password and drop a video on the page. [Self-hosting](docs/self-hosting.md) goes on from here, and the [documentation](docs/README.md) covers the rest.

## What it does

- **Upload** large files straight from the browser to object storage (S3 multipart, resumable), or bulk-import a folder from the CLI.
- **Manage** videos in libraries and nested collections; replace a source file without breaking embeds.
- **Transcode** once into a clean H.264/AAC ladder (360p–1080p, capped CRF, aligned keyframes).
- **Package** as HLS with 6-second MPEG-TS segments encrypted with AES-128; content keys never leave the database.
- **Protect** playback with short-lived sessions, a key server, signed embed tokens, a domain allowlist and a dynamic watermark.
- **Deliver** through any S3-compatible storage (Cloudflare R2, AWS S3, Backblaze B2, Garage, SeaweedFS…) and a CDN driver chosen by environment variables.
- **Play** on any modern browser with an hls.js-based player that embeds as an iframe and emits player.js events.
- **Control access** with built-in accounts or any OpenID Connect provider (Keycloak, authentik, Zitadel, Microsoft Entra ID, Google…), configured with `AUTH_PROVIDERS` the way Directus does it, roles mapped from your groups, and scoped API keys for your backend.

AES-128 is not DRM. The [security model](docs/security.md) says what it stops and what it does not. The design keeps a path open to Widevine and FairPlay later without re-encoding.

## Design principles

1. **Runs on one machine.** `docker compose up` starts everything; scale by adding workers.
2. **Few moving parts.** Postgres and one object storage are the only hard dependencies; the job queue lives in Postgres.
3. **No lock-in.** Storage and CDN are drivers selected by environment variables.
4. **Secure by default.** Segments are always encrypted; keys only travel through the key server.
5. **Transcode once, package many times.** Clean renditions are kept so packaging can be redone (DRM, DASH) without re-encoding.
6. **The API is the product.** Everything the dashboard does is available through a documented REST API.
7. **Honest about limits.** The docs say plainly what AES-128 protects against.

## Architecture

```mermaid
flowchart LR
  subgraph Ingest
    Admin[Dashboard or CLI] -->|create, presign| API[API /v1]
    Admin -->|PUT parts| Private[(Private bucket)]
    API -->|jobs| PG[(Postgres)]
    PG <-->|jobs, wrapped keys| Worker[Worker + FFmpeg]
    Worker <-->|source, clean renditions| Private
    Worker -->|encrypted segments| Media[(Media bucket)]
  end
  subgraph Playback
    Site[Embedding site] -->|iframe + signed token| Player[Player on hls.js]
    Player <-->|playlists, keys| Play[Playback and key server]
    Player -->|segments| CDN[CDN]
    Media --> CDN
    Play --- PG
  end
```

Viewers fetch encrypted segments from the CDN. Playlists and keys only come from the API, and only for a valid playback session.

## Repository layout

```
apps/
  api/          Hono HTTP API, playback and key server (AGPL-3.0)
  worker/       pg-boss + FFmpeg transcode/package worker (AGPL-3.0)
  dashboard/    Vue 3 + shadcn-vue admin dashboard (AGPL-3.0)
  player/       hls.js embeddable player (MIT)
packages/
  core/         shared Zod schemas, env config and domain types (AGPL-3.0)
  sdk-js/       JavaScript/TypeScript API client SDK (MIT)
  embed-sdk/    player.js iframe wrapper SDK (MIT)
cli/            operator & bulk-import CLI (AGPL-3.0)
deploy/compose/ Docker Compose production and live-reload stacks
deploy/monitoring/ Grafana dashboard, Prometheus configuration and alerts
docs/           Documentation and architecture decisions
examples/       Scripts to start from, such as moving from Bunny Stream
bdd/            Gherkin specifications and Cucumber.js harness
```

## Roadmap

| Milestone | Scope |
| --- | --- |
| [v0.1](https://github.com/1112145/open-vod/milestone/1) | One library: upload, transcode, AES-128 HLS, key server, embed, watermark, basic dashboard with sign-in through built-in accounts or any OpenID Connect provider, owner/editor roles, `cloudflare` and `generic` CDN drivers |
| [v0.2](https://github.com/1112145/open-vod/milestone/2) | Multiple libraries with library-scoped API keys and roles, OAuth 2.0 and trusted-header sign-in, provider tokens for the API, two-factor sign-in, audit log, OpenAPI and SDK, webhooks, strict mode, signed segment URLs, `cloudfront` and `bunny` drivers, seek previews, captions and chapters |
| [v0.3](https://github.com/1112145/open-vod/milestone/3) | Chunked parallel encoding, NVENC, progressive availability, Helm chart |
| [v0.4](https://github.com/1112145/open-vod/milestone/4) | Analytics: views, watch time, bandwidth |
| [v1.0](https://github.com/1112145/open-vod/milestone/5) | Stable API, complete self-hosting docs, external security review |

Progress is tracked in the [Roadmap issue](https://github.com/1112145/open-vod/issues/1). Every scenario is tagged with the milestone that must make it pass (`@v0.1`, `@v0.2`).

## License

- Server side (`apps/api`, `apps/worker`, `apps/dashboard`, `packages/core`, `cli`): [AGPL-3.0-only](LICENSE).
- Player and client libraries (`apps/player`, `packages/sdk-js`, `packages/embed-sdk`): MIT. Each of these carries its own `LICENSE` file.

Sites and apps that embed the player or call the API are not bound by the AGPL. Anyone who runs a modified server for other people must publish their changes.

Contributions come in under the same licenses, with a [DCO](CONTRIBUTING.md#developer-certificate-of-origin) sign-off; there is no CLA.
