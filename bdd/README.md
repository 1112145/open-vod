# Behaviour specifications

These Gherkin features describe what open-vod must do. They are written before the code and are the acceptance criteria of each milestone. Every scenario runs as a test, except those tagged `@planned`.

## Layout

```
features/
  upload/       direct multipart upload, bulk import
  library/      libraries, videos, collections, status lifecycle
  processing/   probe, transcode, package, images, jobs
  protection/   playback sessions, playlists, key server, allowlist, watermark, strict mode
  playback/     embed, player controls, player events, compatibility
  delivery/     storage and CDN drivers
  api/          API keys, webhooks
  auth/         dashboard sign-in, identity providers, users and roles, audit log
  dashboard/    admin dashboard
  operations/   self-hosting, backup and restore
```

## Tags

| Tag | Meaning |
| --- | --- |
| `@v0.1`, `@v0.2` | Milestone that must make the scenario pass |
| `@planned` | Not built yet, so it is never run. The pull request that builds it removes this tag |
| `@upload`, `@library`, `@processing`, `@security`, `@playback`, `@delivery`, `@api`, `@auth`, `@dashboard`, `@ops` | Area |
| `@e2e` | Needs a real browser |
| `@compat` | Runs on the device matrix before each release |
| `@cli` | Drives the command-line tool |

A tag on a feature applies to all of its scenarios. Features that mix milestones put the milestone tag on each scenario instead.

## Glossary

- **Library**: the tenant unit, with its own settings, embed secret, API keys and webhooks.
- **Video and version**: a video has one current version. Replacing the source file or repackaging creates a new version; the embed code stays the same.
- **Rendition**: one quality level (for example 720p) of a version, stored unencrypted in the private bucket.
- **Segment**: a 6-second MPEG-TS piece of a rendition, encrypted with AES-128, stored in the media bucket and served by the CDN.
- **Content key**: the 16-byte AES key of a version, or of a range of segments when keys rotate. Stored only in the database, wrapped with the master key.
- **Master key**: `KEY_ENCRYPTION_KEY`, the key that wraps content keys.
- **Embed token**: a short-lived JWT that the embedding site's backend signs with the library's embed secret.
- **Playback session**: what the player gets in exchange for an embed token. It scopes playlists and key requests to one video, one viewer and one origin.
- **Key server**: the API endpoint that returns a content key for a valid session.
- **Strict mode**: the key server wraps each key for the session, so only the project's player can unwrap it.
- **Provider**: one way to sign in to the dashboard, listed in `AUTH_PROVIDERS` and set up with `AUTH_<NAME>_*` variables named as in Directus. Its driver says how it works: `local` (email and password), `openid`, and later `oauth2` and `header`.
- **Role mapping**: `AUTH_<NAME>_ROLE_MAPPING`, a JSON object from a provider's group names to open-vod roles (`owner`, `editor`).

## Writing scenarios

- Describe behaviour in domain words, not UI clicks or implementation details.
- Status values (`"ready"`) and error codes (`"upload_incomplete"`) are the exact strings the API returns.
- Hosts such as `learn.example.com`, `player.example.com`, `media.example.com` and `api.example.com` are placeholders.
- One feature per capability. Use `Background` for shared setup and `Scenario Outline` for tables of cases.

## Running them

```sh
pnpm --filter @open-vod/bdd run install:browsers   # once
pnpm test:bdd:stack                                # starts the stack, tests, removes it
```

You also need Docker and FFmpeg. The whole run takes about 20 minutes on two cores. To work on a few scenarios, keep the stack:

```sh
BDD_KEEP_STACK=1 pnpm test:bdd:stack
pnpm test:bdd -- features/playback/embed.feature
docker compose -p open-vod-bdd down -v             # when you are done
```

The scenarios for [Kubernetes](features/operations/kubernetes.feature) need Helm, and a cluster next to that stack:

```sh
sh bdd/kubernetes/start.sh
BDD_KUBERNETES=1 pnpm test:bdd -- features/operations/kubernetes.feature
docker rm -fv open-vod-k3s
```

If a page now and then stops loading with `ERR_NETWORK_CHANGED`, look for another container on your computer that keeps restarting. Chromium drops its requests whenever a network interface comes or goes.

## Phones and Safari

[`compatibility.feature`](features/playback/compatibility.feature) also drives real devices:

- **Chrome on Android:** connect a phone with USB debugging, or start an emulator that has Chrome, and set `ANDROID_SERIAL` to its name in `adb devices`. Without it, Chromium pretends to be a phone.
- **Safari** needs a Mac, and Xcode for the iPhone and iPad simulators. The services run without Docker there:

  ```sh
  brew install postgresql@17 seaweedfs ffmpeg
  export PATH="$(brew --prefix postgresql@17)/bin:$PATH"
  sudo safaridriver --enable                       # once
  pnpm build
  pnpm test:bdd:native -- --name "on Safari on macOS$" features/playback/compatibility.feature
  ```

  A Mac without any sound output needs a virtual one, or videos stand still in Safari: `brew install blackhole-2ch`.

## How the harness works

- `steps/` has the step definitions, in the same folders as the features. `support/` has what they share.
- The stack is the production Compose file with other ports (`support/stack.ts`), Postgres in memory, and the real images. **After a change in the worker, player or dashboard, build its image again.**
- Scenarios that need their own settings start the API from source, with a database copied from a template.
- Keycloak and authentik only start when a scenario signs in through them, and then keep running. authentik needs a few minutes for its first start.
- Browsers are driven with Playwright, and Safari with WebDriver. Pages of other sites, such as `learn.example.com`, are answered by the test itself.
- FFmpeg makes the test videos, and keeps them in `/tmp/open-vod-bdd-media`.

Skipped on purpose: Safari on other computers than Macs, and R2 and S3 without [credentials](../docs/development.md#storage-tests-against-the-cloud).
