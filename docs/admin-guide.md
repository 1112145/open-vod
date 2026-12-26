# Admin guide

## The first owner

A new instance has no account and no default password. Create the first owner on the server:

```sh
docker compose exec api open-vod create-owner you@example.com
```

It prints a link that works once, within 24 hours, to choose a password. Without any password sign-in, an [identity provider](identity-providers.md) can bring the first owner instead: the first person whose group is mapped to `owner` becomes one.

## People and roles

| | Editor | Owner |
| --- | --- | --- |
| Upload, rename, move, replace and delete videos | ✓ | ✓ |
| Collections, previews, embed codes | ✓ | ✓ |
| Library settings and the embed secret | | ✓ |
| API keys | | ✓ |
| People and their roles | | ✓ |
| Audit log | | ✓ |

**Limited to some libraries:** choose **only in some libraries** when you add someone or change their role, and give them a role in each. They do not see the other libraries. The owner of a library also manages its settings, API keys and embed secret; people, the audit log, and adding or deleting libraries stay with owners of the whole instance.

**Invite someone:** open **Users → Add user**, enter the email address and the role, and send them the link yourself; open-vod does not send it. The link works once, within 48 hours. Instead of using it, they can also sign in through an identity provider with the same, verified address.

**Change or remove someone** on the same page. Removing ends their sessions at once. The last owner cannot be removed or become an editor. When a role is managed by an identity provider, change the person's groups there.

**Forgotten password:** with a [mail server configured](configuration.md#sign-in), people choose **Forgot your password?** on the sign-in page and get a link that works once, within 30 minutes. Otherwise, on the server:

```sh
docker compose exec api open-vod reset-password dana@example.com
```

This signs them out everywhere and prints a link, valid for 24 hours.

**Identity provider down and no password sign-in:** `open-vod sign-in-link you@example.com` prints a link that signs in once, within 15 minutes.

## Videos

Drop files on the **Videos** page. Big files go straight to the storage in parts, and an interrupted upload continues when you choose the same file again on the video's page.

Below the title, outside of the [collections](#collections), you see how many videos the library has and how big their source files are, including files you replaced. The versions that open-vod makes from them take more space on top. Deleted videos do not count, although their files stay for a few days. API: `GET /v1/library/usage`.

| Status | Meaning |
| --- | --- |
| No file yet | |
| Uploading | The file is on its way |
| Waiting to be processed | A worker takes it when it is free |
| Processing | Being checked, encoded and encrypted, with a percentage |
| Ready | Can be played |
| Failed | See the reason on the video's page, then try again or upload another file |

- **Add from an address:** when a file is already on the web, give its address and the server fetches it. It must lead to the file itself, not to a page that shows it, and the server must be able to open it without signing in. Links that contain a signature work.
- **Replace the file:** open the video and choose a new one. Viewers keep the old version until the new one is ready. The embed code stays the same.
- **Captions:** on the video's page, enter a language and choose a `.vtt` or `.srt` file, up to about 1 MB. Viewers turn captions on with **CC** or the key `c`, and the player remembers their choice. Captions and chapters stay when you replace the file of the video.
- **Sound in several languages:** put all sound tracks in the file you upload, each with its language, and viewers choose in the player, which remembers their choice. The first track is the usual one. Tracks without a language are left out, because cameras and screen recorders also write one for each microphone. With FFmpeg, you add a dubbed track like this:

  ```sh
  ffmpeg -i lesson.mp4 -i lesson-vi.m4a -map 0:v -map 0:a -map 1:a -c copy \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=vie lesson-2.mp4
  ```

  Videos from before this version get their other languages when you upload the file again. A long video that can be watched [before it is done](configuration.md) has only the first track until then.
- **Title in other languages:** under **Translated names** on the video's page. The player and the search know all of them.
- **Chapters:** one per line, such as `1:05 Practice`. The player marks them on the seek bar and shows their titles there.
- **Repackage:** encrypts the video again with new keys, without encoding. Use it when a key may have leaked, after changing `KEY_ROTATION_SEGMENTS`, or to give a video from before version 0.2 its previews on the seek bar.
- **Delete:** playback stops at once. The files are removed after 7 days, or what `DELETED_VIDEO_RETENTION` says.

open-vod makes 360p, 480p, 720p and 1080p versions, as far as the source is large enough. It never enlarges a video. Each library can choose [fewer qualities](#settings).

## Collections

Collections work like folders: they hold videos and other collections. **Videos** starts at the top level of the library. Choose a collection to see what is in it.

- **Add one** with **New collection**. It goes into the collection that is open.
- **Upload** into the open collection, or drop files from your computer on the one they belong in.
- **Move** videos and collections by dragging them onto a collection, or out again onto a name in the path above the title. To move many at once, tick them first. Without a mouse, use **Move to…**. A move can be undone for a few seconds.
- **Find a video:** the search and **All videos** go through the whole library and say which collection a video is in.
- **Rename or delete** one in its menu **⋮**. When you delete a collection, the videos and collections in it move up to where it was. No video is deleted.

Moving a video does not change its embed code.

## Analytics

**Analytics** shows how often the videos of a library were watched, for how long and how much data that took. A video's page shows its own numbers of the last 30 days.

- **Views** are sessions that started to play. Someone who loads the page again and plays counts again. Previews in the dashboard do not count.
- **Watch time** is how long videos really played. Pauses, waiting and skipped parts do not count.
- **Data** is what players loaded. On iPhones and iPads outside strict mode, and in apps that do not report it, it is an estimate from the quality on screen. The bill of your CDN is the exact number: it also contains downloads by other programs.

Players report every 30 seconds, at a pause and when the page closes, so the last seconds can be missing after a crash. Reports come from the viewer's browser. open-vod refuses impossible ones, but someone who may watch a video could still inflate its numbers a little.

Days begin at midnight in UTC. The numbers are kept as long as the video, and say nothing about who watched. API: `GET /v1/library/analytics` and `GET /v1/videos/{id}/analytics`.

## Libraries

A library keeps the videos of one team, site or customer apart from the others. It has its own videos, collections, API keys, embed secret and settings. A new instance has one, called "Default"; many never need another.

Owners add one with **+** next to the library's name in the menu. Then choose the sites that may embed its videos. Its **short name** is part of every embed code and cannot be changed later; the name can.

To delete a library, delete its videos first, wait until their files are gone from storage (7 days, or what `DELETED_VIDEO_RETENTION` says), and then use **Settings → Delete library**. Its API keys, collections and the record of who watched what go with it.

## Settings

Each library has its own.

- **Sites that may embed the player:** one address per line, such as `https://learn.example.com`. While the list is empty, no site can show the player. The dashboard's own preview always works.
- **Show watermarks:** shows the text from each viewer's token over the video.
- **Qualities:** what new uploads are encoded into. Fewer qualities take less time and storage, but viewers with a slow connection need a small one. A video smaller than every chosen quality keeps its own size.
- **Players one viewer may have open at a time:** makes it harder to share an account. A viewer is whoever has the same `sub` in the embed token. A closed player makes room at once, or after 90 seconds when the browser crashed. Sessions made for [native apps](native-apps.md) count until they expire or your server ends them.
- **Strict mode:** makes ready-made download tools fail, but leaves out old iPhones. See the [security model](security.md#strict-mode).
- **Look of the player:** a colour for its controls, and a logo in the top left corner that comes and goes with them. The logo is public.
- **Embed secret:** for the server that signs [embed tokens](embedding.md). To replace it, for example after someone left who knew it: add a new one, move your server to it, then retire the old one. Both work in between. If the secret has leaked, retire it at once: sessions that run already go on until they expire.
- **Webhook:** tells your server when a video is ready. See [Webhooks](webhooks.md).

## Two-factor authentication

For people who sign in with a password. Under **Your account → Two-factor authentication**, scan the QR code with an authenticator app, enter the code it shows, and keep the ten recovery codes. From then on, signing in also needs a code. This signs you out in all other browsers.

**Require it for everyone:** turn it on for your own account, then tick the box on the **Users** page. Whoever signs in with a password and has not set it up is signed out, and sets it up at the next sign-in.

**Someone lost their device:** they can sign in with a recovery code. If they have none, use **Users → Reset** next to their name, after making sure that it is really them who asks. An owner with no other owner to ask runs this on the server:

```sh
docker compose exec api open-vod reset-two-factor dana@example.com
```

A one-time link from `open-vod sign-in-link` does not ask for a code.

## Audit log

**Audit log** lists who did what, when and from which IP address: sign-ins and failed ones, people and roles, API keys, library settings, embed and webhook secrets and deleted videos, including what was done with the command line on the server. Filter it by person, action and day.

Nobody can change entries in open-vod. They are deleted after a year, or what `AUDIT_LOG_RETENTION` says. The IP address is only right when `TRUSTED_PROXIES` fits your setup.

## API keys

| Scope | Can | Use it for |
| --- | --- | --- |
| `full` | Everything an editor can do | Imports, a CMS that manages videos |
| `playback` | Only create playback sessions | A backend of a mobile app |

A key belongs to the library it was created in, and works only there. It is shown once. No key can manage people, keys or settings.

## Command line

`open-vod` is in the API container:

```sh
docker compose exec api open-vod --help
```

### Import a folder

```sh
docker compose run --rm -v /srv/videos:/videos:ro \
  -e OPEN_VOD_API_KEY=ovk_… \
  api open-vod import /videos --collections
```

- `--collections` turns folders into collections.
- `--mapping <file>` writes a `.csv` or `.json` list of files and their video IDs. The folder of that file must be writable.
- `--parallel <n>` sets how many files and parts to send at once, 4 by default.

Run the same command again after an interruption: finished files are skipped, and half-sent ones continue. Imports wait behind videos that people upload in the dashboard.

### Import from another host

`open-vod import-list` has the server fetch the videos of a list. [Moving from another host](migration.md) explains it.

### Create a key in a script

```sh
KEY=$(docker compose exec -T api open-vod create-api-key "LMS backend" --scope playback --expires-in 365d)
```

Only the key goes to standard output. With several libraries, choose one with `--library <short name>`.

## Language of the dashboard

The dashboard is in English or Vietnamese. It follows the browser until someone chooses a language, at the bottom of the menu or under the sign-in form. The choice is kept in that browser. Emails and the command line are in English.
