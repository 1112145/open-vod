# Moving from another host

open-vod fetches your videos from the old host itself. Nobody has to download and upload them, and each keeps its old ID as `externalId`, so your site can find it.

1. [Make a list](#the-list) of your videos: a JSON file with their IDs, titles and addresses. For [Bunny Stream](#bunny-stream) there is a script.
2. [Import the list](#import-the-list).
3. [Change the players on your site](#change-your-site).
4. Close the old account when nothing asks for it anymore.

Both hosts work side by side until then, so you can move one course at a time. If you still have your original files on a disk, [import the folder](admin-guide.md#import-a-folder) instead: every encoding costs quality, and hosts often only give back an encoded copy.

## The list

```json
[
  {
    "externalId": "b1946ac9",
    "title": "Lesson one",
    "url": "https://old-host.example.com/b1946ac9/original.mp4",
    "collection": "Basics",
    "chapters": [{ "start": 0, "title": "Welcome" }],
    "captions": [{ "language": "en", "label": "English", "url": "https://old-host.example.com/b1946ac9/en.vtt" }]
  }
]
```

| Field | |
| --- | --- |
| `externalId` | The old ID, or your own. Each may be there once |
| `title` | |
| `url` | A file that FFmpeg can read, such as MP4, MOV or MKV. Not a playlist (`.m3u8`) and not a web page |
| `collection` | Optional. Created if it is missing |
| `chapters` | Optional. `start` in seconds |
| `captions` | Optional. WebVTT or SubRip files |

The workers fetch the videos, and the command line fetches the captions. Both must be able to do so without a cookie or a special header. An address may contain a signature, as long as it is valid until a worker gets to that video.

## Import the list

With an [API key](admin-guide.md#api-keys) of the library that should get the videos:

```sh
docker compose exec -T -e OPEN_VOD_API_KEY=ovk_… \
  api open-vod import-list - < videos.json
```

Try it with the first two or three videos of the list. The command ends as soon as every video is in the queue; the dashboard shows how the workers get on.

Run it again at any time, also with a newer list. Videos that are there are left alone, those that failed are fetched again from the address in the list, and missing captions are added.

`--mapping /somewhere/mapping.csv` writes which old ID became which video. The file is written inside the container, so mount a folder to keep it. You can also ask the API for one video: `GET /v1/videos?externalId=b1946ac9`.

## Bunny Stream

[`examples/migrate-from-bunny.mjs`](../examples/migrate-from-bunny.mjs) makes the list, with collections, chapters and captions. It needs Node.js 22 and nothing else, and only reads from your library:

```sh
BUNNY_LIBRARY_ID=12345 \
BUNNY_API_KEY=… \
BUNNY_CDN_URL=https://vz-….b-cdn.net \
  node examples/migrate-from-bunny.mjs > videos.json
```

All three are on the **API** page of your video library.

For each video the script takes the original file, or else the largest [MP4 file](https://bunny.net/docs/stream/mp4-downloads.md). It names the videos that have neither. Those were uploaded while **Keep original files** and **MP4 fallback** were off: turn on MP4 fallback, encode them again at Bunny, and make a new list. Libraries with MediaCage DRM have no MP4 files.

During the import, the files must open without a token or a referrer. If you use token authentication, blocked direct access or allowed referrers for the pull zone, turn them off for that time. Your videos are less protected then, so choose a quiet moment.

| Bunny Stream | open-vod |
| --- | --- |
| Video library | [Library](admin-guide.md#libraries) |
| Collection | Collection |
| `guid` of a video | `externalId` |
| `https://player.mediadelivery.net/embed/{library}/{guid}` | `https://player.vod.example.com/embed/{library}/{video ID}` |
| `token` and `expires`: a SHA-256 hash | `token`: a [JWT that names the viewer](embedding.md#sign-a-token). Always needed |
| `t=30s` | `start=30` |
| player.js | [player.js](embedding.md#control-the-player). Your code keeps working |
| MediaCage Basic | [What open-vod protects against](security.md) |
| MediaCage Enterprise (Widevine, FairPlay) | Nothing. open-vod has no DRM |
| Webhooks with a status number | [Webhooks](webhooks.md) with an event type, signed |

## Cloudflare Stream

Cloudflare gives back an MP4 file that it makes from its own encoding. Ask for one per video, and wait until its `status` is `ready`:

```sh
curl -X POST -H "Authorization: Bearer $CLOUDFLARE_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/stream/$VIDEO_UID/downloads"
```

Put `result.default.url` into the list as `url`. A video that requires signed URLs also needs [a token with `downloadable`](https://developers.cloudflare.com/stream/viewing-videos/download-videos/) in that address.

## Mux

Add a [static rendition](https://www.mux.com/docs/guides/download-your-videos) with the resolution `highest` to each asset. When its `status` is `ready`, the file is at `https://stream.mux.com/{PLAYBACK_ID}/highest.mp4`. A signed playback ID needs a token in that address.

## Any other host

Everything works that has an address for each file. Many hosts have an API that lists the videos with a link to download them; the [script for Bunny](../examples/migrate-from-bunny.mjs) shows how little is needed to turn that into a list. Files in an S3 bucket can be listed with presigned URLs.

## Change your site

1. Find the video for each old ID, with the mapping file or `externalId`, and store the new ID next to the old one.
2. Add your site under **Settings → Sites that may embed the player**.
3. Have your server [sign a token](embedding.md#sign-a-token) for each viewer. This is more than most hosts ask for: every viewer gets a token of their own.
4. Replace the iframe.

Before you close the old account, look at its statistics: any views that are left show pages you forgot.
