# Security model

## In one sentence

open-vod makes it hard to watch without permission and to download with ordinary tools, but **it cannot stop a viewer who may watch a video from keeping a copy.** AES-128 HLS is not DRM.

## What happens when someone presses play

1. Your server signs an **embed token** for one video and one viewer, with the library's embed secret.
2. The player exchanges it for a **playback session**. The API checks the signature, the expiry and the video.
3. Playlists are written for this session. Segments are encrypted and come from the CDN.
4. The **key server** gives out the content key, only for a valid session of this video, and logs the request.

Content keys are stored in the database only, encrypted with the master key. They are never written to a bucket.

## What it stops

| Attempt | Why it fails |
| --- | --- |
| Opening the storage or CDN address of a segment | It is encrypted |
| Changing the video, viewer or watermark in the embed address | The token is signed |
| Using your bandwidth from other sites | Only with [signed addresses](cdn.md#signed-addresses): the CDN refuses segments without a valid signature |
| Sharing an embed address | It stops working when the token expires. Until then it works, so keep tokens short |
| Sharing an account with many people | A library can limit how many players one viewer has open. Someone who changes the player can still finish a video whose key they already have |
| Embedding the player on another site | Browsers refuse to show it outside the allowed origins |
| Stealing the storage bucket or a CDN log | Neither contains keys |
| Stealing a database backup | Keys in it are encrypted with the master key |

## What it does not stop

| Attempt | What helps |
| --- | --- |
| Looking at the poster and the previews on the seek bar, which are small pictures without encryption, one for every 10 seconds | Only players with a session learn the address of the previews. With [signed addresses](cdn.md#signed-addresses) that address also expires |
| Recording the screen | The watermark shows whose session it was |
| A downloader that runs inside a real session, or takes the playlist address from the browser's tools | The key limit per session, short sessions and the logs make it visible, not impossible. [Strict mode](#strict-mode) makes it harder |
| Hiding the watermark with the browser's tools | The player puts it back within a second. A viewer who also stops the player's code can still hide it, so it only deters casual leaks |
| Reading the key out of the browser's memory | Only DRM such as Widevine or FairPlay answers this |
| Pretending to be an allowed site outside a browser | Origins are a rule for browsers. The token is what protects the video |

If a contract requires DRM, open-vod is not enough today. The clean renditions are kept so that DRM can be added later without encoding again.

## Strict mode

Without it, anything that speaks HLS can play a session: a downloader only needs the address of the playlist, which the browser's tools show. With strict mode, an owner's choice in the settings of a library, the key server encrypts each key for one session. The player gets the secret to undo that when it starts the session. A downloader that only has the address gets a key that decrypts nothing.

It stops ready-made tools, not somebody who studies how the player works: the code is public, and the secret reaches the browser. It is still not DRM.

It costs some reach:

- iPhones and iPads need iOS 17.1 or newer. Older ones get a message. AirPlay no longer works.
- The player needs HTTPS, except on localhost.
- Your own apps have to [unwrap the keys](native-apps.md#strict-mode).

A session that is already open goes on as it began.

## Your part

- **Embed secret.** Whoever has it can watch everything. Sign on your server, never in a browser or an app. You can [replace it](admin-guide.md#settings) without a pause.
- **Token lifetime.** The player can ask your page for a new token, so [one hour or less](embedding.md#long-videos) works for long videos too. Check in your own system that the viewer still has access each time you sign one.
- **API keys.** Give a backend that only plays videos the scope `playback`.
- **Master key.** Store it [apart from the backups](backup-restore.md).
- **Private bucket.** Never public. It holds the videos unencrypted.
- **Host names.** Give the player, the dashboard and the API one each, over HTTPS.
- **`/metrics`.** Block it in your proxy.
- **Viewer IDs and watermarks.** They are personal data and are stored with each session for 90 days. An internal ID works as well as an email address.

## Dashboard accounts

- Passwords have at least 12 characters and are stored with Argon2id.
- Five wrong passwords within 15 minutes lock an account for 15 minutes. One address may fail 50 times.
- Sessions live on the server and end when someone signs out, changes their password or is removed. The cookie is `HttpOnly`, `Secure` and `SameSite=Lax`.
- Sensitive actions are written to an [audit log](admin-guide.md#audit-log) that only owners can read and that cannot be changed through open-vod. Someone with full access to the database could still change it.
- Tokens, API keys and links are stored as hashes only. Tokens of an identity provider are encrypted with `KEY_ENCRYPTION_KEY`.
- With the driver [`header`](identity-providers.md#a-reverse-proxy-that-signs-people-in), whoever reaches the API from the address of your proxy can sign in as anyone. Read its section before you use it.
- People who sign in with a password can turn on [two-factor authentication](admin-guide.md#two-factor-authentication), and owners can require it. Its secrets are encrypted with `KEY_ENCRYPTION_KEY`, recovery codes are stored as hashes, and five wrong codes lock the second step for 15 minutes. People who sign in through an [identity provider](identity-providers.md) use the provider's own.

## Reporting a problem

Please do not open a public issue. Use **Report a vulnerability** on the [Security tab](https://github.com/1112145/open-vod/security) of the repository. If you do not see that button, open an issue that only asks for a private contact, without any details.
