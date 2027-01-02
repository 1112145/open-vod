<!-- Generated from the OpenAPI document of the API by `pnpm generate`. Do not edit. -->

# API reference

Every request the API knows and every type in it. [The guide](api.md) explains how to sign in, how uploads work and what the error codes mean.

The same as an OpenAPI 3.1 document, for tools: [`openapi.json`](openapi.json), or `GET /v1/openapi.json` of your own instance.

Programs must ignore properties they do not know, because later versions may add some.

## Videos

Videos, their captions and how they are processed.

### `GET /v1/videos`

List videos, newest first.

- Who: Editors, API keys with full access
- Answer: 200, [VideoPage](#videopage)
- SDK: `client.videos.list()`

| Query | Type | |
| --- | --- | --- |
| `status` (optional) | `created`, `uploading`, `uploaded`, `processing`, `ready`, `failed` |  |
| `q` (optional) | string | Words from the title in any language, with or without diacritics. At most 200 characters. |
| `collectionId` (optional) | UUID or `"none"` | The ID of a collection, or "none" for videos outside every collection. |
| `externalId` (optional) | string | 1 to 255 characters. |
| `limit` (optional) | integer | 1 to 100. `50` by default. |
| `cursor` (optional) | UUID | `nextCursor` of the page before. |

### `POST /v1/videos`

Create a video, without a file yet.

- Who: Editors, API keys with full access
- Body: [NewVideo](#newvideo)
- Answer: 201, { video: [Video](#video) }
- SDK: `client.videos.create()`

### `GET /v1/videos/{id}`

Get a video.

- Who: Editors, API keys with full access
- Answer: 200, { video: [Video](#video) }
- SDK: `client.videos.get()`

### `PATCH /v1/videos/{id}`

Change what is said about a video.

- Who: Editors, API keys with full access
- Body: [VideoChanges](#videochanges)
- Answer: 200, { video: [Video](#video) }
- SDK: `client.videos.update()`

### `DELETE /v1/videos/{id}`

Delete a video.

Playback stops at once. The files are removed later.

- Who: Editors, API keys with full access
- Answer: 204
- SDK: `client.videos.remove()`

### `GET /v1/videos/{id}/captions/{language}`

Get the captions in a language.

- Who: Editors, API keys with full access
- Answer: 200, { captions: [Captions](#captions) }
- SDK: `client.videos.captions()`

### `PUT /v1/videos/{id}/captions/{language}`

Add captions in a language, or replace them.

- Who: Editors, API keys with full access
- Body: [NewCaptions](#newcaptions)
- Answer: 200, { captions: [CaptionTrack](#captiontrack) }
- SDK: `client.videos.setCaptions()`

### `DELETE /v1/videos/{id}/captions/{language}`

Delete the captions in a language.

- Who: Editors, API keys with full access
- Answer: 204
- SDK: `client.videos.removeCaptions()`

### `POST /v1/videos/{id}/import`

Have the server fetch the file from an address, instead of an upload.

- Who: Editors, API keys with full access
- Body: [VideoImport](#videoimport)
- Answer: 202, { video: [Video](#video) }
- SDK: `client.videos.importFrom()`

### `POST /v1/videos/{id}/retry`

Run the processing stage that failed again.

- Who: Editors, API keys with full access
- Answer: 202, { video: [Video](#video) }
- SDK: `client.videos.retry()`

### `POST /v1/videos/{id}/repackage`

Build the encrypted files again with new keys, without encoding anything.

- Who: Editors, API keys with full access
- Answer: 202, { video: [Video](#video) }
- SDK: `client.videos.repackage()`

### `POST /v1/videos/{id}/playback-sessions`

Let a viewer play a video in a native app or another player.

- Who: Editors, API keys of both kinds
- Body: [NewPlaybackSession](#newplaybacksession)
- Answer: 201, { session: [PlaybackSession](#playbacksession) }
- SDK: `client.videos.createPlaybackSession()`

### `GET /v1/videos/{id}/analytics`

Get views, watch time and data of a video, for each day.

At most 366 days at once.

- Who: Editors, API keys with full access
- Answer: 200, { analytics: [VideoAnalytics](#videoanalytics) }
- SDK: `client.videos.analytics()`

| Query | Type | |
| --- | --- | --- |
| `from` (optional) | string | A day in UTC. 29 days before `to` when left out. |
| `to` (optional) | string | Included. Today when left out. |

### `POST /v1/videos/{id}/preview`

Get an address for the dashboard's preview.

- Who: Signed-in people
- Answer: 200, [Preview](#preview)
- SDK: `client.videos.preview()`

## Uploads

Files go straight to the storage, in parts.

### `POST /v1/videos/{id}/uploads`

Start the upload of a file for a video.

On a video that has a file, this replaces it.

- Who: Editors, API keys with full access
- Body: [NewUpload](#newupload)
- Answer: 201, { upload: [Upload](#upload) }
- SDK: `client.uploads.open()`

### `GET /v1/uploads/{id}`

Get an upload, to continue it.

- Who: Editors, API keys with full access
- Answer: 200, { upload: [Upload](#upload) }
- SDK: `client.uploads.get()`

### `DELETE /v1/uploads/{id}`

Cancel an upload.

- Who: Editors, API keys with full access
- Answer: 204
- SDK: `client.uploads.abort()`

### `POST /v1/uploads/{id}/parts`

Get the addresses to send parts to.

At most 100 parts at once. The addresses work for one hour.

- Who: Editors, API keys with full access
- Body: [PartUrlRequest](#parturlrequest)
- Answer: 200, { parts: list of [PartUrl](#parturl) }
- SDK: `client.uploads.signParts()`

### `POST /v1/uploads/{id}/complete`

Finish an upload and start processing.

- Who: Editors, API keys with full access
- Body (optional): [UploadCompletion](#uploadcompletion)
- Answer: 200, { video: [Video](#video) }
- SDK: `client.uploads.complete()`

## Playback sessions

For native apps and other players.

### `DELETE /v1/playback-sessions/{id}`

End a playback session at its next key request.

- Who: Editors, API keys with full access
- Answer: 204
- SDK: `client.playbackSessions.revoke()`

## Collections

Folders for videos.

### `GET /v1/collections`

List collections.

- Who: Editors, API keys with full access
- Answer: 200, { collections: list of [Collection](#collection) }
- SDK: `client.collections.list()`

### `POST /v1/collections`

Create a collection.

- Who: Editors, API keys with full access
- Body: [NewCollection](#newcollection)
- Answer: 201, { collection: [Collection](#collection) }
- SDK: `client.collections.create()`

### `PATCH /v1/collections/{id}`

Rename or move a collection.

- Who: Editors, API keys with full access
- Body: [CollectionChanges](#collectionchanges)
- Answer: 200, { collection: [Collection](#collection) }
- SDK: `client.collections.update()`

### `DELETE /v1/collections/{id}`

Delete a collection.

Never deletes the videos in it.

- Who: Editors, API keys with full access
- Answer: 204
- SDK: `client.collections.remove()`

| Query | Type | |
| --- | --- | --- |
| `contents` (optional) | `move_up` | `move_up` moves its videos and sub-collections to where the collection was. Without it, only an empty collection can be deleted. |

## Library

Settings, embed secrets and the webhook of the library you work in.

### `GET /v1/library`

Get the library you work in.

- Who: Editors, API keys with full access
- Answer: 200, { library: [Library](#library) }
- SDK: `client.library.get()`

### `PATCH /v1/library`

Change the settings of the library.

- Who: Signed-in owners
- Body: [LibraryChanges](#librarychanges)
- Answer: 200, { library: [Library](#library) }
- SDK: `client.library.update()`

### `PUT /v1/library/logo`

Set the logo in the corner of the player.

The body is the image itself: PNG, JPEG or WebP, at most 256 KiB.

- Who: Signed-in owners
- Body: `application/octet-stream`, `image/png`, `image/jpeg`, `image/webp`
- Answer: 200, { library: [Library](#library) }
- SDK: `client.library.setLogo()`

### `DELETE /v1/library/logo`

Remove the logo.

- Who: Signed-in owners
- Answer: 200, { library: [Library](#library) }
- SDK: `client.library.removeLogo()`

### `GET /v1/library/embed-secrets`

List the embed secrets, oldest first.

Tokens signed with any of them are accepted.

- Who: Signed-in owners
- Answer: 200, { embedSecrets: list of [EmbedSecret](#embedsecret) }
- SDK: `client.library.embedSecrets()`

### `POST /v1/library/embed-secrets`

Add an embed secret.

A library has at most two.

- Who: Signed-in owners
- Body (optional): [NewEmbedSecret](#newembedsecret)
- Answer: 201, { embedSecret: [EmbedSecret](#embedsecret) }
- SDK: `client.library.addEmbedSecret()`

### `DELETE /v1/library/embed-secrets/{kid}`

Delete an embed secret.

Tokens signed with it are refused from now on. Never the last one.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.library.retireEmbedSecret()`

### `GET /v1/library/webhook`

Get the webhook.

- Who: Signed-in owners
- Answer: 200, { webhook: [Webhook](#webhook) }
- SDK: `client.library.webhook()`

### `PUT /v1/library/webhook`

Set the webhook.

Null turns it off. The secret stays the same.

- Who: Signed-in owners
- Body: [Webhook](#webhook)
- Answer: 200, { webhook: [Webhook](#webhook) }
- SDK: `client.library.setWebhook()`

### `GET /v1/library/webhook/secret`

Get the secret that webhooks are signed with.

- Who: Signed-in owners
- Answer: 200, { secret: string }
- SDK: `client.library.webhookSecret()`

### `POST /v1/library/webhook/secret`

Replace the secret that webhooks are signed with.

The old secret stops being used at once.

- Who: Signed-in owners
- Answer: 200, { secret: string }
- SDK: `client.library.replaceWebhookSecret()`

### `GET /v1/library/webhook/deliveries`

List the last deliveries, newest first.

They are kept for 30 days.

- Who: Signed-in owners
- Answer: 200, { deliveries: list of [WebhookDelivery](#webhookdelivery) }
- SDK: `client.library.webhookDeliveries()`

| Query | Type | |
| --- | --- | --- |
| `limit` (optional) | integer | 1 to 100. `20` by default. |

### `GET /v1/library/analytics`

Get views, watch time and data of all videos, for each day.

At most 366 days at once.

- Who: Editors, API keys with full access
- Answer: 200, { analytics: [LibraryAnalytics](#libraryanalytics) }
- SDK: `client.library.analytics()`

| Query | Type | |
| --- | --- | --- |
| `from` (optional) | string | A day in UTC. 29 days before `to` when left out. |
| `to` (optional) | string | Included. Today when left out. |
| `sort` (optional) | `views`, `watchedSeconds`, `loadedBytes` | Which videos come first. `views` by default. |
| `limit` (optional) | integer | How many videos. 1 to 100. `20` by default. |

### `GET /v1/library/usage`

Get the number of videos and the size of their source files.

- Who: Editors, API keys with full access
- Answer: 200, { usage: [LibraryUsage](#libraryusage) }
- SDK: `client.library.usage()`

## Libraries

All libraries of the instance.

### `GET /v1/libraries`

List the libraries you may work in, oldest first.

An API key only sees its own.

- Who: Editors, API keys with full access
- Answer: 200, { libraries: list of [Library](#library) }
- SDK: `client.libraries.list()`

### `POST /v1/libraries`

Create a library.

- Who: Signed-in owners
- Body: [NewLibrary](#newlibrary)
- Answer: 201, { library: [Library](#library) }
- SDK: `client.libraries.create()`

### `DELETE /v1/libraries/{slug}`

Delete a library without videos.

Never the last one.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.libraries.remove()`

## API keys

Keys for programs. Each belongs to one library.

### `GET /v1/api-keys`

List API keys.

- Who: Signed-in owners
- Answer: 200, { apiKeys: list of [ApiKey](#apikey) }
- SDK: `client.apiKeys.list()`

### `POST /v1/api-keys`

Create an API key.

The key is shown only once.

- Who: Signed-in owners
- Body: [NewApiKey](#newapikey)
- Answer: 201, { apiKey: [ApiKey](#apikey); key: string }
- SDK: `client.apiKeys.create()`

### `DELETE /v1/api-keys/{id}`

Revoke an API key.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.apiKeys.revoke()`

## People

Who may sign in, and what they may do.

### `GET /v1/users`

List people and open invitations.

- Who: Signed-in owners
- Answer: 200, { users: list of [User](#user); invitations: list of [Invitation](#invitation) }
- SDK: `client.users.list()`

### `POST /v1/users`

Invite someone.

The link is shown only once. Send it to the person yourself.

- Who: Signed-in owners
- Body: [NewUser](#newuser)
- Answer: 201, { invitation: [Invitation](#invitation); link: string }
- SDK: `client.users.invite()`

### `PATCH /v1/users/{id}`

Change someone's role.

- Who: Signed-in owners
- Body: [UserChanges](#userchanges)
- Answer: 200, { user: [User](#user) }
- SDK: `client.users.update()`

### `DELETE /v1/users/{id}`

Remove someone.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.users.remove()`

### `DELETE /v1/users/{id}/two-factor`

Turn two-factor authentication off for someone who lost their device.

Signs them out everywhere.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.users.resetTwoFactor()`

### `DELETE /v1/users/invitations/{id}`

Withdraw an invitation.

- Who: Signed-in owners
- Answer: 204
- SDK: `client.users.revokeInvitation()`

## Instance

What owners decide for all libraries.

### `GET /v1/instance`

Get what owners decide for the whole instance.

- Who: Signed-in owners
- Answer: 200, { instance: [InstanceSettings](#instancesettings) }
- SDK: `client.instance.get()`

### `PATCH /v1/instance`

Change what owners decide for the whole instance.

Requiring two-factor authentication signs out who came in with a password alone.

- Who: Signed-in owners
- Body: [InstanceChanges](#instancechanges)
- Answer: 200, { instance: [InstanceSettings](#instancesettings) }
- SDK: `client.instance.update()`

## Audit log

Who did what, when and from which address.

### `GET /v1/audit-log`

List who did what, newest first.

Entries cannot be changed: other methods answer 405.

- Who: Signed-in owners
- Answer: 200, [AuditPage](#auditpage)
- SDK: `client.auditLog.list()`

| Query | Type | |
| --- | --- | --- |
| `person` (optional) | string | Part of the name of who did it, or of what it was done to. 1 to 320 characters. |
| `action` (optional) | [AuditAction](#auditaction) |  |
| `from` (optional) | time |  |
| `to` (optional) | time | Exclusive. |
| `limit` (optional) | integer | 1 to 100. `50` by default. |
| `cursor` (optional) | UUID | `nextCursor` of the page before. |

## Sign-in

For the dashboard. Programs should use API keys.

### `GET /v1/auth/providers`

List the ways to sign in.

- Who: Anyone
- Answer: 200, [SignInOptions](#signinoptions)
- SDK: `client.auth.options()`

### `GET /v1/auth/session`

Get who is signed in.

- Who: Signed-in people
- Answer: 200, { user: [User](#user) }
- SDK: `client.auth.session()`

### `POST /v1/auth/sign-in`

Sign in with a password.

- Who: Anyone
- Body: [Credentials](#credentials)
- Answer: 200, [SignInResult](#signinresult)
- SDK: `client.auth.signIn()`

### `POST /v1/auth/two-factor/verify`

Take the second step of a sign-in.

- Who: Anyone
- Body: [TwoFactorCode](#twofactorcode)
- Answer: 200, { user: [User](#user) }
- SDK: `client.auth.verifyTwoFactor()`

### `POST /v1/auth/two-factor/setup`

Get what an authenticator app needs.

- Who: Anyone
- Body: [TwoFactorSetupRequest](#twofactorsetuprequest)
- Answer: 200, [TwoFactorSetup](#twofactorsetup)
- SDK: `client.auth.beginTwoFactorSetup()`

### `POST /v1/auth/two-factor/enable`

Turn two-factor authentication on.

The recovery codes are shown only once.

- Who: Anyone
- Body: [TwoFactorConfirmation](#twofactorconfirmation)
- Answer: 200, { user: [User](#user); recoveryCodes: list of string }
- SDK: `client.auth.enableTwoFactor()`

### `POST /v1/auth/two-factor/disable`

Turn two-factor authentication off.

- Who: Signed-in people
- Body: [CurrentPassword](#currentpassword)
- Answer: 204
- SDK: `client.auth.disableTwoFactor()`

### `POST /v1/auth/two-factor/recovery-codes`

Replace the recovery codes.

- Who: Signed-in people
- Body: [CurrentPassword](#currentpassword)
- Answer: 200, { recoveryCodes: list of string }
- SDK: `client.auth.renewRecoveryCodes()`

### `POST /v1/auth/sign-out`

Sign out.

- Who: Anyone
- Answer: 200, { redirectUrl: string or null }
- SDK: `client.auth.signOut()`

### `POST /v1/auth/password`

Change your password.

- Who: Signed-in people
- Body: [PasswordChange](#passwordchange)
- Answer: 204
- SDK: `client.auth.changePassword()`

### `POST /v1/auth/links/inspect`

Get what a link is for.

- Who: Anyone
- Body: [LinkToken](#linktoken)
- Answer: 200, [LinkInfo](#linkinfo)
- SDK: `client.auth.inspectLink()`

### `POST /v1/auth/invitations/accept`

Create your account from an invitation.

- Who: Anyone
- Body: [InvitationAnswer](#invitationanswer)
- Answer: 201, [SignInResult](#signinresult)
- SDK: `client.auth.acceptInvitation()`

### `POST /v1/auth/forgot-password`

Send a link if someone with this email has a password.

The answer does not tell.

- Who: Anyone
- Body: [PasswordResetRequest](#passwordresetrequest)
- Answer: 202, {  }
- SDK: `client.auth.forgotPassword()`

### `POST /v1/auth/reset-password`

Set a new password through a link.

- Who: Anyone
- Body: [PasswordReset](#passwordreset)
- Answer: 200, [SignInResult](#signinresult)
- SDK: `client.auth.resetPassword()`

### `POST /v1/auth/one-time-sign-in`

Sign in through a link.

- Who: Anyone
- Body: [LinkToken](#linktoken)
- Answer: 200, { user: [User](#user) }
- SDK: `client.auth.oneTimeSignIn()`

## About

The version of the instance and this document.

### `GET /v1`

Get the version of open-vod.

- Who: Anyone
- Answer: 200, { service: string; version: string }

### `GET /v1/openapi.json`

Get the OpenAPI document of this instance.

- Who: Anyone
- Answer: 200, object

## Sign-in at a provider

Addresses that a browser opens.

### `GET /v1/auth/providers/{name}/login`

Sign in at an identity provider.

Open it in the browser, which is sent on to the provider.

- Who: Anyone
- Answer: 302

| Query | Type | |
| --- | --- | --- |
| `returnTo` (optional) | string | A path in the dashboard. |
| `prompt` (optional) | `"login"` | Ask an OpenID Connect provider to show its sign-in form, even if it still knows the browser. |

### `GET /v1/auth/providers/{name}/callback`

Where the identity provider sends the browser back to.

- Who: Anyone
- Answer: 302

## Playback

What the player uses. No API key is needed, and no answer may be cached.

### `POST /play/sessions`

Exchange an embed token for a session.

- Who: Viewers, with a token
- Body: [PlayerSessionRequest](#playersessionrequest)
- Answer: 201, [PlayerSession](#playersession)

### `POST /play/sessions/refresh`

Extend a session with a new embed token.

- Who: Viewers, with a token
- Body: [PlayerSessionRenewal](#playersessionrenewal)
- Answer: 200, { expiresAt: time; segmentQuery: string or null }

### `POST /play/sessions/heartbeat`

Report that the player is still open.

Every `heartbeatSeconds`, when the session has that.

- Who: Viewers, with a token
- Body: [PlayerHeartbeat](#playerheartbeat)
- Answer: 200, { status: `"ok"` }

### `POST /play/sessions/progress`

Report how much was watched so far, for the analytics.

Totals of the session, so a lost report does no harm. The body may be sent as text.

- Who: Viewers, with a token
- Body: [PlayerProgress](#playerprogress)
- Answer: 204

### `POST /play/sessions/end`

Report that the player was closed.

- Who: Viewers, with a token
- Body: [PlayerGoodbye](#playergoodbye)
- Answer: 204

### `GET /play/embed-policy`

Get which sites may embed the player, in the header `X-Frame-Ancestors`.

Asked by the web server in front of the player.

- Who: Anyone
- Answer: 204

| Query | Type | |
| --- | --- | --- |
| `library` (optional) | string |  |
| `token` (optional) | string |  |

### `GET /play/{videoId}/master.m3u8`

Get the master playlist.

- Who: Viewers, with a token
- Answer: 200, `application/vnd.apple.mpegurl`

| Query | Type | |
| --- | --- | --- |
| `token` | string | The token of a playback session. |

### `GET /play/{videoId}/{rendition}/index.m3u8`

Get the playlist of one quality.

- Who: Viewers, with a token
- Answer: 200, `application/vnd.apple.mpegurl`

| Query | Type | |
| --- | --- | --- |
| `token` | string | The token of a playback session. |

### `GET /play/{videoId}/previews.vtt`

Get the small pictures of the seek bar.

- Who: Viewers, with a token
- Answer: 200, `text/vtt`

| Query | Type | |
| --- | --- | --- |
| `token` | string | The token of a playback session. |

### `GET /play/{videoId}/captions/{file}`

Get captions as WebVTT.

`file` is the language with `.vtt` at the end.

- Who: Viewers, with a token
- Answer: 200, `text/vtt`

| Query | Type | |
| --- | --- | --- |
| `token` | string | The token of a playback session. |

### `GET /keys/{videoId}/{index}`

Get a content key.

16 bytes. In strict mode it is wrapped for the session.

- Who: Viewers, with a token
- Answer: 200, `application/octet-stream`

| Query | Type | |
| --- | --- | --- |
| `token` | string | The token of a playback session. |

### `GET /logos/{id}/{version}`

Get the logo of a library.

- Who: Anyone
- Answer: 200, `image/*`

## Types

### AnalyticsFilter

| Property | Type | |
| --- | --- | --- |
| `from` (optional) | string | A day in UTC. 29 days before `to` when left out. |
| `to` (optional) | string | Included. Today when left out. |

### ApiKey

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `name` | string |  |
| `scope` | [ApiKeyScope](#apikeyscope) |  |
| `prefix` | string | The first characters of the key, to recognise it. The key itself is shown only once. |
| `lastUsedAt` | time or null |  |
| `expiresAt` | time or null |  |
| `revokedAt` | time or null |  |
| `createdAt` | time |  |

### ApiKeyScope

`full` manages videos; `playback` can only create playback sessions.

`full`, `playback`

### AudioTrack

| Property | Type | |
| --- | --- | --- |
| `language` | string or null | BCP 47, or null when the source file does not say. |
| `label` | string | What viewers see in the menu. |

### AuditAction

`signed_in`, `sign_in_failed`, `password_changed`, `password_link_created`, `two_factor_enabled`, `two_factor_disabled`, `two_factor_reset`, `recovery_codes_renewed`, `instance_settings_changed`, `sign_in_link_created`, `user_invited`, `invitation_withdrawn`, `user_added`, `user_role_changed`, `user_removed`, `api_key_created`, `api_key_revoked`, `library_created`, `library_changed`, `library_deleted`, `embed_secret_shown`, `embed_secret_added`, `embed_secret_retired`, `webhook_changed`, `webhook_secret_shown`, `webhook_secret_replaced`, `video_deleted`

### AuditEntry

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `actor` | { type: `user`, `api_key`, `operator`, `unknown`; id: string or null; name: string } | `operator` is someone on the server, `unknown` someone who did not get in. |
| `action` | [AuditAction](#auditaction) |  |
| `library` | { id: UUID; name: string } or null |  |
| `target` | { id: string or null; name: string } or null | What it was done to. |
| `details` | object |  |
| `ipAddress` | string or null |  |
| `createdAt` | time |  |

### AuditFilter

| Property | Type | |
| --- | --- | --- |
| `person` (optional) | string | Part of the name of who did it, or of what it was done to. 1 to 320 characters. |
| `action` (optional) | [AuditAction](#auditaction) |  |
| `from` (optional) | time |  |
| `to` (optional) | time | Exclusive. |
| `limit` (optional) | integer | 1 to 100. `50` by default. |
| `cursor` (optional) | UUID | `nextCursor` of the page before. |

### AuditPage

| Property | Type | |
| --- | --- | --- |
| `entries` | list of [AuditEntry](#auditentry) |  |
| `nextCursor` | string or null | Pass it as `cursor` to get the next page. Null on the last one. |

### CaptionTrack

| Property | Type | |
| --- | --- | --- |
| `language` | string | BCP 47, such as `en` or `pt-BR`. |
| `label` | string | What viewers see in the menu. |

### Captions

| Property | Type | |
| --- | --- | --- |
| `language` | string | BCP 47, such as `en` or `pt-BR`. |
| `label` | string | What viewers see in the menu. |
| `content` | string | WebVTT. |

### Chapter

| Property | Type | |
| --- | --- | --- |
| `start` | number | Seconds from the beginning of the video. 0 to 1000000. |
| `title` | string | 1 to 200 characters. |

### Collection

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `name` | string |  |
| `parentId` | UUID or null |  |
| `videoCount` (optional) | integer | Only in the list of collections. |
| `createdAt` | time |  |
| `updatedAt` | time |  |

### CollectionChanges

| Property | Type | |
| --- | --- | --- |
| `name` (optional) | string | 1 to 200 characters. |
| `parentId` (optional) | UUID or null |  |

### CollectionRemoval

| Property | Type | |
| --- | --- | --- |
| `contents` (optional) | `move_up` | `move_up` moves its videos and sub-collections to where the collection was. Without it, only an empty collection can be deleted. |

### Credentials

| Property | Type | |
| --- | --- | --- |
| `email` | string | At most 320 characters. |
| `password` | string | At most 1000 characters. |

### CurrentPassword

| Property | Type | |
| --- | --- | --- |
| `currentPassword` | string | At most 1000 characters. |

### DailyStats

| Property | Type | |
| --- | --- | --- |
| `day` | string |  |
| `views` | integer | Sessions that started to play. |
| `watchedSeconds` | number | Playing time, without the pauses. |
| `loadedBytes` | number | Video data that players loaded. |

### DeliveryFilter

| Property | Type | |
| --- | --- | --- |
| `limit` (optional) | integer | 1 to 100. `20` by default. |

### EmbedSecret

| Property | Type | |
| --- | --- | --- |
| `kid` | string |  |
| `secret` | string |  |
| `createdAt` | string |  |

### ErrorInfo

| Property | Type | |
| --- | --- | --- |
| `code` | string | Stable, so programs can act on it. |
| `message` | string | For people. It may change. |

### InstanceChanges

| Property | Type | |
| --- | --- | --- |
| `requireTwoFactor` (optional) | boolean | Everyone who signs in with a password must also use two-factor authentication. |

### InstanceSettings

| Property | Type | |
| --- | --- | --- |
| `requireTwoFactor` | boolean | Everyone who signs in with a password must also use two-factor authentication. |

### Invitation

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `email` | string |  |
| `role` | [Role](#role) |  |
| `expiresAt` | time |  |
| `createdAt` | time |  |

### InvitationAnswer

| Property | Type | |
| --- | --- | --- |
| `token` | string | What follows the # in the link. 1 to 200 characters. |
| `password` | string | At most 1000 characters. |
| `name` (optional) | string | At most 200 characters. |

### Library

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `name` | string |  |
| `slug` | string | The short name in embed codes. It never changes. |
| `allowedOrigins` | list of string | Sites that may embed the player, for example "https://learn.example.com". |
| `watermarkEnabled` | boolean |  |
| `strictMode` | boolean | Whether keys only work in open-vod's own player, or in an app that unwraps them. |
| `renditions` | list of [RenditionName](#renditionname) | What new uploads are encoded into, never larger than the source. |
| `maxConcurrentSessions` | integer or null | How many sessions one viewer may have at the same time, or null for no limit. |
| `accentColor` | string or null | The colour of the player's controls, such as "#d92d20", or null for open-vod's own. |
| `logoUrl` | string or null |  |
| `createdAt` | time |  |
| `updatedAt` | time |  |

### LibraryAnalytics

| Property | Type | |
| --- | --- | --- |
| `from` | string |  |
| `to` | string |  |
| `totals` | [WatchStats](#watchstats) | Deleted videos are included. |
| `days` | list of [DailyStats](#dailystats) |  |
| `videos` | list of [VideoStats](#videostats) | Those with the highest numbers. |

### LibraryAnalyticsFilter

| Property | Type | |
| --- | --- | --- |
| `from` (optional) | string | A day in UTC. 29 days before `to` when left out. |
| `to` (optional) | string | Included. Today when left out. |
| `sort` (optional) | `views`, `watchedSeconds`, `loadedBytes` | Which videos come first. `views` by default. |
| `limit` (optional) | integer | How many videos. 1 to 100. `20` by default. |

### LibraryChanges

| Property | Type | |
| --- | --- | --- |
| `name` (optional) | string | 1 to 200 characters. |
| `allowedOrigins` (optional) | list of string | Sites that may embed the player, for example "https://learn.example.com". At most 100 entries. |
| `watermarkEnabled` (optional) | boolean |  |
| `strictMode` (optional) | boolean | Whether keys only work in open-vod's own player, or in an app that unwraps them. |
| `renditions` (optional) | list of [RenditionName](#renditionname) | What new uploads are encoded into, never larger than the source. At least 1 entries. |
| `maxConcurrentSessions` (optional) | integer or null | How many sessions one viewer may have at the same time, or null for no limit. |
| `accentColor` (optional) | string or null | The colour of the player's controls, such as "#d92d20", or null for open-vod's own. |

### LibraryRole

`owner`, `editor`

### LibraryRoles

Short name of a library to the role in it.

object of [LibraryRole](#libraryrole)

### LibraryUsage

| Property | Type | |
| --- | --- | --- |
| `videos` | integer | In every status. Deleted videos do not count. |
| `sourceBytes` | integer | Size of the source files of these videos, with those that were replaced. What open-vod makes from them takes more space. |

### LinkInfo

| Property | Type | |
| --- | --- | --- |
| `kind` | [LinkKind](#linkkind) |  |
| `email` | string |  |
| `role` | [Role](#role) |  |
| `expiresAt` | time |  |

### LinkKind

`invite`, `password_reset`, `one_time_sign_in`

### LinkToken

| Property | Type | |
| --- | --- | --- |
| `token` | string | What follows the # in the link. 1 to 200 characters. |

### NewApiKey

| Property | Type | |
| --- | --- | --- |
| `name` | string | 1 to 200 characters. |
| `scope` | [ApiKeyScope](#apikeyscope) |  |
| `expiresAt` (optional) | time or null |  |

### NewCaptions

| Property | Type | |
| --- | --- | --- |
| `content` | string | WebVTT or SubRip (.srt), which is converted. |
| `label` (optional) | string | The name of the language in that language by default. 1 to 100 characters. |

### NewCollection

| Property | Type | |
| --- | --- | --- |
| `name` | string | 1 to 200 characters. |
| `parentId` (optional) | UUID or null |  |

### NewEmbedSecret

| Property | Type | |
| --- | --- | --- |
| `kid` (optional) | string | Its name in the tokens. Made up when left out. |

### NewLibrary

| Property | Type | |
| --- | --- | --- |
| `name` | string | 1 to 200 characters. |
| `slug` (optional) | string | a-z, 0-9 and hyphens. Made from the name when left out: "Internal training" becomes "internal-training". |

### NewPlaybackSession

| Property | Type | |
| --- | --- | --- |
| `viewerId` | string | The viewer's ID in your own system. 1 to 255 characters. |
| `watermark` (optional) | string | At most 200 characters. |
| `expiresIn` (optional) | integer | Seconds, one hour by default. |

### NewUpload

| Property | Type | |
| --- | --- | --- |
| `filename` | string | 1 to 500 characters. |
| `fileSize` | integer | Bytes. |
| `contentType` (optional) | string | At most 200 characters. |

### NewUser

| Property | Type | |
| --- | --- | --- |
| `email` | string | At most 320 characters. |
| `role` | [Role](#role) |  |
| `libraryRoles` (optional) | [LibraryRoles](#libraryroles) |  |

### NewVideo

| Property | Type | |
| --- | --- | --- |
| `title` | string | 1 to 500 characters. |
| `titles` (optional) | object of string | The title in other languages, by BCP 47 tag. Viewers of any other language see `title`. Replaces all of them. |
| `collectionId` (optional) | UUID or null |  |
| `externalId` (optional) | string or null | Your own ID for the video, unique in the library. |
| `metadata` (optional) | object | Whatever you like, at most 16 KiB of JSON. |
| `chapters` (optional) | list of [Chapter](#chapter) | Replaces all chapters. At most 500 entries. |

### PartUrl

| Property | Type | |
| --- | --- | --- |
| `partNumber` | integer |  |
| `url` | string | Send the bytes of the part here with PUT. |
| `expiresAt` | time |  |

### PartUrlRequest

| Property | Type | |
| --- | --- | --- |
| `partNumbers` | list of integer | Starting at 1. 1 to 100 entries. |
| `network` (optional) | `public`, `internal` | "internal" gives addresses for programs next to the storage, in the server's own network. `public` by default. |

### PasswordChange

| Property | Type | |
| --- | --- | --- |
| `currentPassword` | string | At most 1000 characters. |
| `newPassword` | string | At most 1000 characters. |

### PasswordReset

| Property | Type | |
| --- | --- | --- |
| `token` | string | What follows the # in the link. 1 to 200 characters. |
| `password` | string | At most 1000 characters. |

### PasswordResetRequest

| Property | Type | |
| --- | --- | --- |
| `email` | string | 1 to 320 characters. |

### PlayableCaptions

| Property | Type | |
| --- | --- | --- |
| `language` | string | BCP 47, such as `en` or `pt-BR`. |
| `label` | string | What viewers see in the menu. |
| `url` | string |  |

### PlaybackSession

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `videoId` | UUID |  |
| `version` | integer |  |
| `viewerId` | string |  |
| `watermark` | string or null |  |
| `token` | string |  |
| `manifestUrl` | string | Hand this to any HLS player, unless the library uses strict mode. |
| `keySecret` | string or null | In strict mode: what your app needs to unwrap the keys, in Base64. Otherwise null. |
| `captions` | list of [PlayableCaptions](#playablecaptions) | WebVTT files to add to your player. |
| `expiresAt` | time |  |

### PlayerGoodbye

| Property | Type | |
| --- | --- | --- |
| `sessionToken` | string | 1 to 200 characters. |

### PlayerHeartbeat

| Property | Type | |
| --- | --- | --- |
| `sessionToken` | string | 1 to 200 characters. |
| `video` | UUID |  |

### PlayerProgress

| Property | Type | |
| --- | --- | --- |
| `sessionToken` | string | 1 to 200 characters. |
| `video` | UUID |  |
| `watchedSeconds` | number | How long the video has played in this session, without the pauses. |
| `loadedBytes` | number or null | How much of the video was loaded in this session, or null for an estimate. |
| `height` | integer or null | The height of the picture on screen. It makes the estimate better. |

### PlayerSession

| Property | Type | |
| --- | --- | --- |
| `sessionId` | UUID |  |
| `sessionToken` | string |  |
| `keySecret` | string or null |  |
| `manifestUrl` | string |  |
| `segmentQuery` | string or null | The signature in the query of every segment, or null when the CDN asks for none. |
| `previewsUrl` | string or null | WebVTT that maps times to small pictures, or null while there are none. |
| `captions` | list of [PlayableCaptions](#playablecaptions) |  |
| `expiresAt` | time |  |
| `viewerId` | string |  |
| `watermark` | string or null |  |
| `heartbeatSeconds` | number or null | How often to report that the player is still open, or null when nobody counts. |
| `theme` | { accentColor: string or null; logoUrl: string or null } |  |
| `video` | { id: UUID; title: string; titles: object of string; chapters: list of [Chapter](#chapter); durationSeconds: number or null; width: integer or null; height: integer or null; posterUrl: [PosterUrls](#posterurls) or null } |  |

### PlayerSessionRenewal

| Property | Type | |
| --- | --- | --- |
| `sessionToken` | string | 1 to 200 characters. |
| `video` | UUID |  |
| `token` | string | 1 to 4000 characters. |

### PlayerSessionRequest

| Property | Type | |
| --- | --- | --- |
| `library` | string | Short name or ID. 1 to 100 characters. |
| `video` | string | 1 to 100 characters. |
| `token` (optional) | string | The embed token. At most 4000 characters. |
| `embedOrigin` (optional) | string | Origin of the page around the player, as far as the browser tells it. At most 300 characters. |

### PosterUrls

| Property | Type | |
| --- | --- | --- |
| `webp` | string |  |
| `jpeg` | string |  |

### Preview

| Property | Type | |
| --- | --- | --- |
| `url` | string | Embed URL for the dashboard, with a token in the name of the person who asked. |
| `expiresAt` | time |  |

### ProcessingPriority

People waiting in front of a screen come first, bulk imports last.

`interactive`, `normal`, `bulk`

### Rendition

| Property | Type | |
| --- | --- | --- |
| `name` | string |  |
| `width` | integer |  |
| `height` | integer |  |
| `averageBandwidth` | number |  |

### RenditionName

The renditions a library can choose from.

`360p`, `480p`, `720p`, `1080p`

### Role

Owners and editors have that role in every library, members only where they are given one.

`owner`, `editor`, `member`

### SignInOptions

| Property | Type | |
| --- | --- | --- |
| `local` | boolean | Whether people can sign in with an email and a password. |
| `passwordResetByEmail` | boolean | Whether a forgotten password can be replaced through a mail. |
| `providers` | list of [SignInProvider](#signinprovider) |  |
| `needsFirstOwner` | boolean |  |
| `firstOwnerFromProvider` | boolean | Whether a provider's role mapping can make someone the first owner. |

### SignInProvider

| Property | Type | |
| --- | --- | --- |
| `name` | string |  |
| `driver` | string |  |
| `label` | string |  |
| `icon` | string or null |  |
| `signInUrl` | string |  |

### SignInResult

What comes after the right password. With `twoFactor` nobody is signed in yet: `code` asks for a code from the authenticator app, `setup` means that the person must set one up first.

{ user: [User](#user) } or { twoFactor: `code`, `setup`; ticket: string }

### TwoFactorCode

| Property | Type | |
| --- | --- | --- |
| `ticket` | string | 1 to 1000 characters. |
| `code` | string | From the authenticator app, or a recovery code. 1 to 100 characters. |

### TwoFactorConfirmation

| Property | Type | |
| --- | --- | --- |
| `ticket` (optional) | string | 1 to 1000 characters. |
| `code` | string | From the authenticator app, or a recovery code. 1 to 100 characters. |

### TwoFactorSetup

| Property | Type | |
| --- | --- | --- |
| `secret` | string | To type into the app by hand. |
| `uri` | string | To show as a QR code. |

### TwoFactorSetupRequest

The ticket of a sign-in that asks for it, or else the current password.

{ ticket: string } or { currentPassword: string }

### Upload

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `videoId` | UUID |  |
| `status` | [UploadStatus](#uploadstatus) |  |
| `filename` | string |  |
| `contentType` | string |  |
| `fileSize` | integer |  |
| `partSize` | integer | Every part has this size, except the last one. |
| `partCount` | integer |  |
| `parts` (optional) | list of [UploadPart](#uploadpart) | Parts that are in storage. Only when a single open upload is requested. |
| `remainingPartNumbers` (optional) | list of integer |  |
| `createdAt` | time |  |
| `updatedAt` | time |  |

### UploadCompletion

| Property | Type | |
| --- | --- | --- |
| `parts` (optional) | list of { partNumber: integer; etag: string } | What you believe to have uploaded, to compare with the storage. At most 10000 entries. |
| `priority` (optional) | [ProcessingPriority](#processingpriority) |  |

### UploadPart

| Property | Type | |
| --- | --- | --- |
| `partNumber` | integer |  |
| `etag` | string |  |
| `size` | integer |  |

### UploadStatus

`open`, `completed`, `aborted`, `expired`

### User

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `email` | string |  |
| `name` | string or null |  |
| `role` | [Role](#role) |  |
| `libraryRoles` | [LibraryRoles](#libraryroles) | Adds to `role`: whichever is stronger counts. |
| `roleManagedBy` | string or null | Name of the identity provider that decides the role, or null when owners set it. |
| `hasPassword` | boolean |  |
| `twoFactorEnabled` | boolean | Whether signing in with the password also needs a code from an authenticator app. |
| `lastSignInAt` | time or null |  |
| `createdAt` | time |  |

### UserChanges

| Property | Type | |
| --- | --- | --- |
| `role` | [Role](#role) |  |
| `libraryRoles` (optional) | [LibraryRoles](#libraryroles) | Replaces all of them. Left out, they stay. |

### Video

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `title` | string |  |
| `titles` | object of string | The title in other languages, by BCP 47 tag. |
| `status` | [VideoStatus](#videostatus) |  |
| `progress` | number | 0 to 100 over the whole processing of a video that is not playable yet. |
| `error` | [ErrorInfo](#errorinfo) or null |  |
| `collectionId` | UUID or null |  |
| `externalId` | string or null |  |
| `metadata` | object |  |
| `chapters` | list of [Chapter](#chapter) | In order of their start. |
| `captions` | list of [CaptionTrack](#captiontrack) |  |
| `audioTracks` | list of [AudioTrack](#audiotrack) | The sound tracks viewers can choose from, the usual one first. Empty when there is one. |
| `durationSeconds` | number or null |  |
| `width` | integer or null |  |
| `height` | integer or null |  |
| `version` | integer or null | The version viewers get, or null while there is nothing to play. |
| `latestVersion` | [VideoVersion](#videoversion) or null |  |
| `renditions` | list of [Rendition](#rendition) |  |
| `posterUrl` | [PosterUrls](#posterurls) or null |  |
| `embed` | { url: string; html: string } | The embed URL without a token, and an iframe with the placeholder `{token}`. |
| `upload` | [Upload](#upload) or null | The upload that is still open, if any. |
| `createdAt` | time |  |
| `updatedAt` | time |  |

### VideoAnalytics

| Property | Type | |
| --- | --- | --- |
| `from` | string |  |
| `to` | string |  |
| `totals` | [WatchStats](#watchstats) |  |
| `days` | list of [DailyStats](#dailystats) |  |

### VideoChanges

| Property | Type | |
| --- | --- | --- |
| `title` (optional) | string | 1 to 500 characters. |
| `titles` (optional) | object of string | The title in other languages, by BCP 47 tag. Viewers of any other language see `title`. Replaces all of them. |
| `collectionId` (optional) | UUID or null |  |
| `externalId` (optional) | string or null | Your own ID for the video, unique in the library. |
| `metadata` (optional) | object | Whatever you like, at most 16 KiB of JSON. |
| `chapters` (optional) | list of [Chapter](#chapter) | Replaces all chapters. At most 500 entries. |

### VideoFilter

| Property | Type | |
| --- | --- | --- |
| `status` (optional) | `created`, `uploading`, `uploaded`, `processing`, `ready`, `failed` |  |
| `q` (optional) | string | Words from the title in any language, with or without diacritics. At most 200 characters. |
| `collectionId` (optional) | UUID or `"none"` | The ID of a collection, or "none" for videos outside every collection. |
| `externalId` (optional) | string | 1 to 255 characters. |
| `limit` (optional) | integer | 1 to 100. `50` by default. |
| `cursor` (optional) | UUID | `nextCursor` of the page before. |

### VideoImport

| Property | Type | |
| --- | --- | --- |
| `url` | string | An http(s) address. At most 8000 characters. |
| `priority` (optional) | [ProcessingPriority](#processingpriority) |  |

### VideoPage

| Property | Type | |
| --- | --- | --- |
| `videos` | list of [Video](#video) |  |
| `nextCursor` | string or null | Pass it as `cursor` to get the next page. Null on the last one. |

### VideoStats

| Property | Type | |
| --- | --- | --- |
| `id` | UUID |  |
| `title` | string |  |
| `views` | integer | Sessions that started to play. |
| `watchedSeconds` | number | Playing time, without the pauses. |
| `loadedBytes` | number | Video data that players loaded. |

### VideoStatus

`created`, `uploading`, `uploaded`, `processing`, `ready`, `failed`, `deleted`

### VideoVersion

| Property | Type | |
| --- | --- | --- |
| `version` | integer |  |
| `status` | `uploaded`, `processing`, `ready`, `failed` |  |
| `progress` | number | 0 to 100. |
| `error` | [ErrorInfo](#errorinfo) or null |  |
| `createdAt` | time |  |
| `readyAt` | time or null |  |

### WatchStats

| Property | Type | |
| --- | --- | --- |
| `views` | integer | Sessions that started to play. |
| `watchedSeconds` | number | Playing time, without the pauses. |
| `loadedBytes` | number | Video data that players loaded. |

### Webhook

| Property | Type | |
| --- | --- | --- |
| `url` | string or null | Where events are sent, or null while the webhook is off. |

### WebhookDelivery

| Property | Type | |
| --- | --- | --- |
| `id` | string | The same as in the header `webhook-id`. |
| `event` | [WebhookEventType](#webhookeventtype) |  |
| `videoId` | UUID or null |  |
| `status` | `pending`, `delivered`, `failed`, `exhausted` | "failed" is tried again, "exhausted" is not. |
| `attempts` | integer |  |
| `lastStatusCode` | integer or null |  |
| `lastError` | string or null |  |
| `createdAt` | time |  |
| `lastAttemptAt` | time or null |  |

### WebhookEvent

The body of a webhook.

| Property | Type | |
| --- | --- | --- |
| `type` | [WebhookEventType](#webhookeventtype) |  |
| `timestamp` | time |  |
| `data` | { library: string; video: { id: UUID; externalId: string or null; title: string; status: [VideoStatus](#videostatus); version: integer or null; durationSeconds: number or null; error: [ErrorInfo](#errorinfo) or null } } |  |

### WebhookEventType

`video.created`, `video.uploaded`, `video.processing`, `video.ready`, `video.failed`, `video.deleted`
