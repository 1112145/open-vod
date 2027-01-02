# Changelog

Notable changes for people who run or embed open-vod.

## 1.0.0 (unreleased)

- **Stable:** the API, webhooks, embedding, SDK, command line and settings stay compatible within 1.x. [Versions and stability](docs/stability.md) has the details.
- **Sound in several languages:** viewers choose between the sound tracks of a video in the player, in apps and in Safari. Every new upload with tracks that name their language has this.
- **Titles in several languages:** `titles` in the API and **Translated names** in the dashboard. The player shows the one in the viewer's language, and the search finds all of them.
- **Dashboard in Vietnamese:** it follows the browser, and everyone can choose.
- **New look of the dashboard:** the menu is at the side, or behind a button on a phone, and the language is chosen with two buttons. The player looks as before.
- **Moving from another host:** `open-vod import-list` has the server fetch videos, captions and chapters from a list, and a script makes that list for Bunny Stream. See the [guide](docs/migration.md).
- **Embed code with a size:** the code from the dashboard, the API and the SDK takes the full width and is 600 pixels high. Code that is already on a page keeps its size until you paste the new one.
- **Size of a library:** the **Videos** page and `GET /v1/library/usage` show how many videos a library has and how big their source files are.
- **Collections as folders:** the dashboard shows collections like folders. Open them, drag videos and files onto them, and move several videos at once. The search goes through all of them.
- **Another account:** people can choose **Sign in with another account** on the sign-in page when an OpenID Connect provider still knows somebody else.
- **Accounts without access:** with `AUTH_<NAME>_DEFAULT_ROLE=member`, everyone at an identity provider can sign in, and sees nothing until an owner gives them a role. See [who gets in](docs/identity-providers.md#who-gets-in).
- **Fixed:** collections could not be deleted in the dashboard, because the question whether to go on was hidden behind another window. What is in a deleted collection now moves up to where it was; in the API, that is `DELETE /v1/collections/{id}?contents=move_up`.
- **Changed in the API:** `DELETE /v1/videos/{id}` answers 204 without a body, and `POST /v1/videos/{id}/retry` answers 202. `GET /v1/library/embed-secret` is gone; use `GET /v1/library/embed-secrets`, which lists them all.

## 0.4.0 (unreleased)

- **Analytics:** views, watch time and amount of data for each video and day, in the dashboard and the API. Views of the last 90 days are taken over; watch time and data are counted from this version on.

## 0.3.0 (unreleased)

- **Watch sooner:** a long new video can be played as soon as its lowest quality is ready. The better ones join as they finish.
- **Several workers for one video:** with `ENCODING_CHUNK_SECONDS`, workers share the encoding of a long source.
- **NVIDIA graphics cards:** `TRANSCODER=ffmpeg-nvenc` encodes on the card instead of the processor.
- **Kubernetes:** a Helm chart, with workers that start when jobs are waiting and end when there is nothing left to do.

## 0.2.0 (unreleased)

- **Several libraries** in one instance, each with its own videos, collections, API keys, embed secret and settings. The dashboard switches between them, and API keys only work in their own. Nothing changes for an instance with one library.
- **Strict mode:** keys only work in open-vod's player, so ready-made download tools fail. iPhones and iPads then need iOS 17.1.
- **Webhooks:** a library can tell your server when a video is created, uploaded, processed, ready, failed or deleted. Signed as in Standard Webhooks and tried again for 24 hours.
- **Qualities:** each library chooses which of 360p, 480p, 720p and 1080p it makes.
- **Session limit:** a library can limit how many players one viewer has open at the same time.
- **Embed secrets can be replaced** without a pause: a library may have two at a time.
- **Roles per library:** people can be limited to some libraries, with a role in each. Provider groups can map to them.
- **Two-factor authentication** with an authenticator app for people who sign in with a password. Owners can require it.
- **Forgotten passwords** can be replaced through a link by email, with a mail server configured in `SMTP_URL`.
- **More identity providers:** OAuth 2.0 without OpenID Connect, such as GitHub, and a reverse proxy that has already signed people in.
- **Sign out** also ends the session at an OpenID Connect provider. With refresh tokens, people who lose access there lose their open sessions within 15 minutes.
- **Access tokens** of an OpenID Connect provider can be used instead of API keys.
- **Audit log:** owners can see who did what, when and from which address.
- **Previews on the seek bar:** a small picture of the moment under the pointer. Older videos get them when you repackage them.
- **Videos from an address:** open-vod can fetch a file from the web, instead of an upload.
- **TUS uploads:** tools that already speak TUS can upload to `/tus`, when `TUS_ENABLED` is on.
- **Captions and chapters:** captions in any number of languages, from WebVTT or SubRip files, and named parts of a video on the seek bar.
- **Look of the player:** each library can have its own colour and logo.
- **OpenAPI:** each instance describes its API at `/v1/openapi.json`. The SDK and the API reference are generated from it.
- **CDN drivers** for CloudFront and Bunny CDN, signed segment addresses against other sites that use your bandwidth, and removal of deleted videos from the CDN.
- **Watermark:** it comes back within a second when a viewer removes or changes it with the browser's tools.

## 0.1.0 (unreleased)

The first usable version, for one library.

- **Upload** straight from the browser to the storage, in parts and resumable. Import whole folders with the command line.
- **Processing:** H.264 and AAC in 360p to 1080p, posters, retries, any number of workers.
- **Protection:** AES-128 HLS with a key server, signed embed tokens, playback sessions, allowed sites and a moving watermark. This is not DRM: see the [security model](docs/security.md).
- **Player** with quality, speed, resume, English and Vietnamese, and player.js events.
- **Dashboard** for videos, collections, people, API keys and settings.
- **Sign-in** with email and password, or any OpenID Connect provider, with owner and editor roles.
- **Storage and CDN:** any S3-compatible storage, Cloudflare with R2, or any other CDN.
- **Operation:** Docker Compose with images for amd64 and arm64, Prometheus metrics, a Grafana dashboard, documented backups and upgrades.
