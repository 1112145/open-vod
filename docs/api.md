# API reference

Base address: `PUBLIC_API_URL`, for example `https://api.vod.example.com`. Bodies are JSON, times are ISO 8601 in UTC, IDs are UUIDs. The API may still change before 1.0.

In JavaScript, [`packages/sdk-js`](../packages/sdk-js) covers all of it with types.

## Signing in

Send an [API key](admin-guide.md#api-keys):

```sh
curl https://api.vod.example.com/v1/videos -H "Authorization: Bearer ovk_…"
```

An [access token of your identity provider](identity-providers.md#access-tokens-for-the-api) works in the same place, if you set that up.

The table says who may call what. **Editor** includes API keys with full access, unless noted otherwise. The dashboard uses a session cookie instead, which only its own address may send with changes.

### Libraries

Videos, uploads, collections, API keys and playback sessions belong to a [library](admin-guide.md#libraries). An API key belongs to one library, works only there and finds nothing of the others.

People work in the libraries they have a role in. The dashboard names one in the header `Open-Vod-Library: <short name>`; without it, a request goes to the oldest of theirs.

## Errors

```json
{ "error": { "code": "video_not_found", "message": "…" } }
```

Programs should look at `code`; messages may change. [All codes](#error-codes) are at the end.

## Videos

| Request | Who | |
| --- | --- | --- |
| `GET /v1/videos` | Editor | List, newest first. Filters: `status`, `q` (title), `collectionId` (or `none`), `externalId`, `limit` (1–100), `cursor`. Answers `{videos, nextCursor}` |
| `POST /v1/videos` | Editor | `{title, collectionId?, externalId?, metadata?, chapters?}` → 201 `{video}`. `chapters` is a list of `{start, title}` with `start` in seconds |
| `GET /v1/videos/:id` | Editor | `{video}` |
| `PATCH /v1/videos/:id` | Editor | The same fields as when creating |
| `PUT /v1/videos/:id/captions/:language` | Editor | `{content, label?}` → `{captions}`. `content` is WebVTT or SubRip, `:language` a tag such as `en` or `pt-BR`. Replaces the captions in that language |
| `GET /v1/videos/:id/captions/:language` | Editor | `{captions}` with `content` as WebVTT |
| `DELETE /v1/videos/:id/captions/:language` | Editor | → 204 |
| `DELETE /v1/videos/:id` | Editor | Playback stops at once → `{id, status}` |
| `POST /v1/videos/:id/uploads` | Editor | `{filename, fileSize, contentType?}` → 201 `{upload}`. On a video that has a file, this replaces it |
| `POST /v1/videos/:id/import` | Editor | `{url, priority?}` → 202 `{video}`. The server fetches the file from this address, instead of an upload |
| `POST /v1/videos/:id/retry` | Editor | Process a failed version again |
| `POST /v1/videos/:id/repackage` | Editor | Encrypt again with new keys → 202 |
| `POST /v1/videos/:id/preview` | Editor | `{url, expiresAt}` for the dashboard's preview |
| `POST /v1/videos/:id/playback-sessions` | Editor, `playback` key | `{viewerId, watermark?, expiresIn?}` → 201 `{session}` with `manifestUrl`, for [native apps](native-apps.md). `captions` lists the WebVTT files. `keySecret` is set in strict mode |
| `DELETE /v1/playback-sessions/:id` | Editor | End a session at its next key request → 204 |

`externalId` is your own ID, unique among the videos of the library.

### Status

| `video.status` | Meaning |
| --- | --- |
| `created` | No file yet |
| `uploading` | An upload is open |
| `uploaded` | The file is complete and waits for a worker |
| `processing` | `progress` goes from 0 to 100 |
| `ready` | Can be played |
| `failed` | `error` has a code and a message |

While a new file replaces that of a playing video, `status` stays `ready`, and `latestVersion` shows how the new one is doing. [Webhooks](webhooks.md) tell your server about each step, so it does not have to ask again and again.

| `video.error.code` | What to do |
| --- | --- |
| `no_video_stream`, `invalid_media` | The file has no picture or is damaged. Upload another |
| `too_long` | Longer than `MAX_VIDEO_DURATION_SECONDS` |
| `upload_expired` | The upload was not finished in time. Upload again |
| `fetch_refused`, `not_a_file`, `private_address`, `file_too_large` | The address given to `import` does not lead to a file that can be fetched. Give another one |
| `fetch_failed` | The server of the file did not send it, after three attempts. Use `retry` later |
| `source_unavailable`, `ffmpeg_failed`, `processing_failed` and others | A problem on the server, after three attempts. Look at the worker's log and use `retry` |

## Uploads

Files go straight to the storage, in parts:

1. Create the video, then `POST /v1/videos/:id/uploads`. The answer has `partSize` and `partCount`.
2. `POST /v1/uploads/:id/parts` with up to 100 part numbers, starting at 1. Each answer has a `url`.
3. `PUT` the bytes of each part to its `url`. Several at a time are fine.
4. `POST /v1/uploads/:id/complete`.

| Request | Who | |
| --- | --- | --- |
| `GET /v1/uploads/:id` | Editor | `{upload}` with `parts` and `remainingPartNumbers`: continue an upload with these |
| `POST /v1/uploads/:id/parts` | Editor | `{partNumbers, network?}` → `{parts: [{partNumber, url, expiresAt}]}`. `network: "internal"` gives addresses for programs next to the storage |
| `POST /v1/uploads/:id/complete` | Editor | `{parts?, priority?}` → `{video}`. `priority` is `interactive`, `normal` or `bulk` |
| `DELETE /v1/uploads/:id` | Editor | Cancel → 204 |

A whole upload with the SDK:

```js
import { readFile } from "node:fs/promises";
import { OpenVodClient } from "@open-vod/sdk";

const client = new OpenVodClient({ baseUrl: "https://api.vod.example.com", apiKey: process.env.OPEN_VOD_API_KEY });
const file = await readFile("lesson.mp4"); // For large files, read one part at a time.

const video = await client.videos.create({ title: "Lesson one" });
const upload = await client.uploads.open(video.id, { filename: "lesson.mp4", fileSize: file.length });
for (let number = 1; number <= upload.partCount; number += 1) {
  const [part] = await client.uploads.signParts(upload.id, [number]);
  const start = (number - 1) * upload.partSize;
  const response = await fetch(part.url, { method: "PUT", body: file.subarray(start, start + upload.partSize) });
  if (!response.ok) throw new Error(`Part ${number} failed with ${response.status}`);
}
await client.uploads.complete(upload.id);
```

### Uploads with TUS

Tools that already speak [TUS](https://tus.io) 1.0 can upload to `/tus` when the operator sets `TUS_ENABLED=true`. The bytes then pass through the API instead of going straight to the storage, so prefer the way above for new code.

```js
import { Upload } from "tus-js-client";

new Upload(file, {
  endpoint: "https://vod.example.com/tus",
  headers: { Authorization: `Bearer ${process.env.OPEN_VOD_API_KEY}` },
  metadata: { filename: "lesson.mp4", title: "Lesson one" },
}).start();
```

- Metadata: `filename`, `filetype` and `title` for a new video, or `videoId` to give an existing video a file. Answers name the video in `Open-Vod-Video`.
- The extensions are `creation` and `termination`. Processing starts with the last byte.
- If your tool or a proxy needs pieces, make them 16 MB or larger. Smaller ones work, but are slower because the storage only takes parts of that size.
- Use it from your server, where the API key is safe. Browsers on other sites are not let in.
- A reverse proxy in front must allow large and long requests to `/tus`, or your tool must send pieces that fit.

## Collections

| Request | Who | |
| --- | --- | --- |
| `GET /v1/collections` | Editor | `{collections}` with `parentId` and `videoCount` |
| `POST /v1/collections` | Editor | `{name, parentId?}` → 201 `{collection}` |
| `PATCH /v1/collections/:id` | Editor | `{name?, parentId?}` |
| `DELETE /v1/collections/:id` | Editor | Only when empty → 204 |

## Libraries, API keys and people

API keys may read their library. Everything else here needs a signed-in owner. The owner of a single library may change its settings, API keys and embed secrets, and nothing else.

| Request | Who | |
| --- | --- | --- |
| `GET /v1/library` | Editor | `{library}` |
| `PATCH /v1/library` | Owner | `{name?, allowedOrigins?, watermarkEnabled?, strictMode?, renditions?, maxConcurrentSessions?, accentColor?}`. `renditions` is a list of `360p`, `480p`, `720p` and `1080p`, for new uploads. `maxConcurrentSessions` is `null` for no limit, `accentColor` a colour such as `#d92d20` or `null` |
| `PUT /v1/library/logo` | Owner | The image itself as the body: PNG, JPEG or WebP, at most 256 KiB → `{library}` |
| `DELETE /v1/library/logo` | Owner | → `{library}` |
| `GET /v1/library/embed-secret` | Owner | `{embedSecret: {kid, secret}}`, the newest |
| `GET /v1/library/embed-secrets` | Owner | `{embedSecrets}`, oldest first. Tokens signed with any of them work |
| `POST /v1/library/embed-secrets` | Owner | `{kid?}` → 201 `{embedSecret}`. A library has at most two |
| `DELETE /v1/library/embed-secrets/:kid` | Owner | Its tokens stop working at once. Never the last one → 204 |
| `GET /v1/library/webhook` | Owner | `{webhook: {url}}`, `null` while [webhooks](webhooks.md) are off |
| `PUT /v1/library/webhook` | Owner | `{url}`, or `null` to turn it off |
| `GET /v1/library/webhook/secret` | Owner | `{secret}` |
| `POST /v1/library/webhook/secret` | Owner | Replace the secret at once → `{secret}` |
| `GET /v1/library/webhook/deliveries` | Owner | `?limit` → `{deliveries}`, newest first, kept for 30 days |
| `GET /v1/libraries` | Editor | `{libraries}` that you may work in, oldest first. An API key sees only its own |
| `POST /v1/libraries` | Owner | `{name, slug?}` → 201 `{library}`. `slug` is the short name in embed codes: a-z, 0-9 and hyphens, made from the name when left out. It never changes |
| `DELETE /v1/libraries/:slug` | Owner | Only without videos, and never the last one → 204 |
| `GET /v1/api-keys` | Owner | `{apiKeys}` |
| `POST /v1/api-keys` | Owner | `{name, scope, expiresAt?}` → 201 `{apiKey, key}`. `key` is shown only here |
| `DELETE /v1/api-keys/:id` | Owner | Revoke → 204 |
| `GET /v1/users` | Owner | `{users, invitations}` |
| `POST /v1/users` | Owner | `{email, role, libraryRoles?}`. `role` is `owner`, `editor`, or `member` for someone who only has the roles in `libraryRoles`, such as `{"training": "editor"}` → 201 `{invitation, link}` |
| `PATCH /v1/users/:id` | Owner | `{role, libraryRoles?}`. `libraryRoles` replaces all of them |
| `DELETE /v1/users/:id` | Owner | → 204 |
| `DELETE /v1/users/invitations/:id` | Owner | Withdraw an invitation → 204 |
| `DELETE /v1/users/:id/two-factor` | Owner | Turn two-factor authentication off for someone who lost their device → 204 |
| `GET /v1/instance` | Owner | `{instance: {requireTwoFactor}}` |
| `PATCH /v1/instance` | Owner | `{requireTwoFactor?}`. Signs out everyone who came in with a password alone |
| `GET /v1/audit-log` | Owner | `?person&action&from&to&limit&cursor` → `{entries, nextCursor}`, newest first. `person` is part of the name of who did it or what it was done to; `from` and `to` are ISO 8601 times. Entries cannot be changed: other methods get 405 |

## Dashboard sign-in

These serve the dashboard. Programs should use API keys.

| Request | |
| --- | --- |
| `GET /v1/auth/providers` | Ways to sign in |
| `POST /v1/auth/sign-in` | `{email, password}` → `{user}` and the session cookie, or `{twoFactor, ticket}` when a second step is needed: `code` or `setup` |
| `POST /v1/auth/two-factor/verify` | `{ticket, code}` → `{user}` and the session cookie. Also takes a recovery code |
| `POST /v1/auth/two-factor/setup` | `{ticket}` or `{currentPassword}` → `{secret, uri}` |
| `POST /v1/auth/two-factor/enable` | `{ticket?, code}` → `{user, recoveryCodes}` |
| `POST /v1/auth/two-factor/disable`, `/recovery-codes` | `{currentPassword}` |
| `POST /v1/auth/sign-out` | → `{redirectUrl}`: where to send the browser to sign out at the identity provider too, or `null` |
| `GET /v1/auth/session` | `{user}` |
| `POST /v1/auth/password` | `{currentPassword, newPassword}` |
| `POST /v1/auth/links/inspect` | `{token}`: what a link is for |
| `POST /v1/auth/invitations/accept`, `/reset-password` | `{token, password}` → like `/sign-in` |
| `POST /v1/auth/forgot-password` | `{email}` → 202, whether or not someone has this email |
| `POST /v1/auth/one-time-sign-in` | `{token}` |
| `GET /v1/auth/providers/:name/login`, `/callback` | Sign-in at an [identity provider](identity-providers.md) |

## Playback

The player uses these. They need no API key, only the token of a viewer. None of the answers may be cached.

| Request | |
| --- | --- |
| `POST /play/sessions` | `{library, video, token}` → 201: exchange an embed token for a session |
| `POST /play/sessions/refresh` | `{sessionToken, video, token}` → `{expiresAt}` |
| `POST /play/sessions/heartbeat` | `{sessionToken, video}`: the player is still open. Every `heartbeatSeconds`, when the session has that |
| `POST /play/sessions/end` | `{sessionToken}`: the player was closed → 204 |
| `GET /play/:videoId/master.m3u8?token=` | Master playlist |
| `GET /play/:videoId/:rendition/index.m3u8?token=` | Playlist of one quality |
| `GET /keys/:videoId/:index?token=` | Content key, 16 bytes |

`GET /healthz`, `/readyz` and `/metrics` are described in [Monitoring](monitoring.md).

## Error codes

| Status | Codes |
| --- | --- |
| 400 | `invalid_request`, `invalid_captions`, `invalid_image`, `invalid_origin`, `invalid_url`, `invalid_slug`, `wrong_password`, `invalid_code`, `no_library_role`, `password_too_short`, `password_too_long` |
| 401 | `unauthenticated`, `invalid_api_key`, `invalid_api_token`, `invalid_credentials`, `sign_in_failed`, `invalid_token`, `token_expired`, `invalid_session`, `session_expired` |
| 403 | `forbidden`, `origin_not_allowed`, `provider_disabled`, `no_role`, `not_invited`, `email_not_verified`, `video_mismatch`, `viewer_mismatch`, `session_revoked` |
| 404 | `not_found`, and `<thing>_not_found`, such as `video_not_found` or `upload_not_found` |
| 405 | `audit_log_read_only` |
| 409 | `mail_not_configured`, `two_factor_enabled`, `two_factor_not_set_up`, `two_factor_required`, `external_id_taken`, `video_processing`, `video_not_ready`, `video_failed`, `upload_in_progress`, `upload_not_open`, `upload_incomplete`, `nothing_to_retry`, `nothing_to_repackage`, `name_taken`, `invalid_parent`, `collection_not_empty`, `slug_taken`, `library_not_empty`, `last_library`, `too_many_embed_secrets`, `embed_secret_id_taken`, `last_embed_secret`, `email_taken`, `last_owner`, `role_managed_by_provider`, `no_password` |
| 410 | `invalid_link` |
| 413 | `request_too_large`, `file_too_large` |
| 429 | `too_many_attempts`, `too_many_key_requests`, `too_many_sessions` |
| 500 | `internal_error` |
