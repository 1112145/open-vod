# API guide

Base address: `PUBLIC_API_URL`, for example `https://api.vod.example.com`. Bodies are JSON, times are ISO 8601 in UTC, IDs are UUIDs. [Versions and stability](stability.md) says what will not change.

[The reference](api-reference.md) lists every request and type. It is generated from the code, like the OpenAPI 3.1 document for your own tools: [`openapi.json`](openapi.json), or `GET /v1/openapi.json` of your instance. In JavaScript, [`packages/sdk-js`](../packages/sdk-js) has a typed method for each request.

## Signing in

Send an [API key](admin-guide.md#api-keys):

```sh
curl https://api.vod.example.com/v1/videos -H "Authorization: Bearer ovk_…"
```

An [access token of your identity provider](identity-providers.md#access-tokens-for-the-api) works in the same place, if you set that up.

The reference says who may call what. The dashboard uses a session cookie instead, which only its own address may send with changes.

### Libraries

Videos, uploads, collections, API keys and playback sessions belong to a [library](admin-guide.md#libraries). An API key belongs to one library, works only there and finds nothing of the others.

People work in the libraries they have a role in. The dashboard names one in the header `Open-Vod-Library: <short name>`; without it, a request goes to the oldest of theirs.

## Errors

```json
{ "error": { "code": "video_not_found", "message": "…" } }
```

Programs should look at `code`; messages may change and new codes may appear. [All codes](#error-codes) are at the end.

## Videos

A video exists before its file does: create it, then [upload](#uploads) the file or give the server [an address](api-reference.md#post-v1videosidimport) to fetch it from. `externalId` is your own ID, unique among the videos of the library.

### Status

| `video.status` | Meaning |
| --- | --- |
| `created` | No file yet |
| `uploading` | An upload is open |
| `uploaded` | The file is complete and waits for a worker |
| `processing` | `progress` goes from 0 to 100 |
| `ready` | Can be played |
| `failed` | `error` has a code and a message |

A long video becomes `ready` as soon as its lowest rendition can be played. The others join `renditions` one by one, until `latestVersion.status` is `ready` too. Viewers get those that were there when they opened the player.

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

A whole upload with the SDK:

```js
import { readFile } from "node:fs/promises";
import { OpenVodClient } from "@open-vod/sdk";

const client = new OpenVodClient({ baseUrl: "https://api.vod.example.com", apiKey: process.env.OPEN_VOD_API_KEY });
const file = await readFile("lesson.mp4"); // For large files, read one part at a time.

const video = await client.videos.create({ title: "Lesson one" });
const upload = await client.uploads.open(video.id, { filename: "lesson.mp4", fileSize: file.length });
for (let number = 1; number <= upload.partCount; number += 1) {
  const [part] = await client.uploads.signParts(upload.id, { partNumbers: [number] });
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

## Who may do what

Editors and API keys with full access manage videos, uploads and collections. API keys may read their library. Settings, API keys, embed secrets, webhooks, people and the audit log need a signed-in owner. The owner of a single library may change its settings, API keys and embed secrets, and nothing else.

`GET /healthz`, `/readyz` and `/metrics` are described in [Monitoring](monitoring.md).

## Error codes

| Status | Codes |
| --- | --- |
| 400 | `invalid_request`, `invalid_captions`, `invalid_image`, `invalid_origin`, `invalid_url`, `invalid_slug`, `wrong_password`, `invalid_code`, `no_library_role`, `password_too_short`, `password_too_long` |
| 401 | `unauthenticated`, `invalid_api_key`, `invalid_api_token`, `invalid_credentials`, `sign_in_failed`, `invalid_token`, `token_expired`, `invalid_session`, `session_expired` |
| 403 | `forbidden`, `origin_not_allowed`, `provider_disabled`, `no_role`, `not_invited`, `email_not_verified`, `video_mismatch`, `viewer_mismatch`, `session_revoked` |
| 404 | `not_found`, and `<thing>_not_found`, such as `video_not_found` or `upload_not_found` |
| 405 | `audit_log_read_only` |
| 409 | `mail_not_configured`, `two_factor_enabled`, `two_factor_not_set_up`, `two_factor_required`, `external_id_taken`, `video_processing`, `video_not_ready`, `video_failed`, `upload_in_progress`, `upload_not_open`, `upload_incomplete`, `nothing_to_retry`, `nothing_to_repackage`, `name_taken`, `invalid_parent`, `collection_not_empty`, `slug_taken`, `library_not_empty`, `last_library`, `too_many_embed_secrets`, `embed_secret_id_taken`, `last_embed_secret`, `embed_secret_not_found`, `email_taken`, `last_owner`, `role_managed_by_provider`, `no_password`, `wrong_offset` (TUS) |
| 410 | `invalid_link`, `upload_not_open` (TUS) |
| 412 | `unsupported_version` (TUS) |
| 413 | `request_too_large`, `file_too_large` |
| 415 | `invalid_request` (TUS) |
| 423 | `upload_locked` (TUS) |
| 429 | `too_many_attempts`, `too_many_key_requests`, `too_many_sessions` |
| 500 | `internal_error` |
