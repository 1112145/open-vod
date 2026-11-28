# Behaviour specifications

These Gherkin features describe what open-vod must do before any code exists. They are the acceptance criteria for each milestone and will become executable tests once the source is initialised.

## Layout

```
features/
  upload/       direct multipart upload, bulk import
  library/      videos, collections, status lifecycle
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

## Running them (planned)

Step definitions will live in `bdd/steps/` (TypeScript, Cucumber.js). API and worker scenarios will run against a Docker Compose test stack (Postgres and Garage); `@e2e` scenarios will drive real browsers with Playwright.
