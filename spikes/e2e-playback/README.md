# Spike: one video from upload to encrypted playback

Throwaway code that tests the riskiest part of the plan before the real build starts: a video goes from a direct browser upload to AES-128 HLS playback, using the design in the plan. It is not the product and will not be merged into `main` as is.

## What it does

1. **Upload.** The API creates a multipart upload and returns presigned URLs. The client sends the parts straight to the private bucket. Every part except the last has the same size (an R2 requirement): at least 16 MiB, more for very large files.
2. **Transcode.** FFmpeg makes 360p and 720p on the shorter side (portrait works too), never upscaling and capping at 60 fps. Video is H.264 Main at a level that fits, with capped CRF and a keyframe every 2 s; audio is AAC.
3. **Package.** FFmpeg encrypts 6 s MPEG-TS segments with AES-128: one content key per video version and a random IV per rendition. Segments go to the media bucket under an immutable versioned prefix. Playlist templates, with a key URI placeholder, go to the private bucket. The content key is stored wrapped with `KEY_ENCRYPTION_KEY` (AES-256-GCM, key ID as AAD).
4. **Session.** A playback session comes from the API key (server to server) or from an embed token: a JWT HS256 with `vid`, `sub`, `wm` and `exp`.
5. **Playlists.** The master and variant playlists are built per session on every request and sent with `no-store`. The key URI carries the session. `BANDWIDTH` and `AVERAGE-BANDWIDTH` are measured from the real segments.
6. **Key server.** It returns the key only for a live, unrevoked session of the same video version.
7. **Player.** The embed page plays with native HLS on Apple devices and hls.js elsewhere; `?engine=native` or `?engine=hlsjs` forces one. It shows a moving watermark from `wm` and logs what happens under the video.

Not covered here; these come in the real build: Postgres and pg-boss (this spike uses a JSON file and an in-process queue), the domain allowlist and origin checks, strict mode, webhooks, the dashboard, CDN drivers and purge, and multiple libraries.

## Run it locally

You need Node.js 22.12 or newer, pnpm, FFmpeg with ffprobe, and Python for [moto](https://github.com/getmoto/moto), a local S3.

```sh
cd spikes/e2e-playback
pnpm install
cp .env.example .env
# Fill KEY_ENCRYPTION_KEY (openssl rand -base64 32), API_KEY and EMBED_SECRET (any long random strings).

pip install "moto[server]"
moto_server -H 127.0.0.1 -p 9000 &

pnpm setup:s3   # buckets and CORS rules
pnpm e2e        # starts the server, runs 34 checks, stops it
pnpm start      # then open http://localhost:8080 to upload a file and play it
```

## Run it against Cloudflare R2

1. Create two buckets, for example `ovod-private` and `ovod-media`, and an R2 API token with Object Read & Write on both.
2. In `.env`, set `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` and `S3_REGION=auto`, remove `S3_FORCE_PATH_STYLE`, and fill in the token's keys. Presigned URLs only work on this S3 endpoint, not on a custom domain.
3. Run `pnpm setup:s3`. If it cannot set CORS, add the printed rules in the dashboard. The private bucket must allow `PUT` from `PUBLIC_URL` and expose `ETag`, or browsers cannot complete the upload.
4. For segments, either leave `MEDIA_BASE_URL` empty (this server proxies them), or connect a custom domain to the media bucket and set `MEDIA_BASE_URL` to it. The custom domain is the CDN path to test.

## Test on real devices

Phones need HTTPS and a URL they can reach. For example, run `cloudflared tunnel --url http://localhost:8080`, set `PUBLIC_URL` to the tunnel's URL and restart. Then, on each device, open the URL, upload or pick a video, and try **auto**, **native**, **hls.js** and **in an iframe**.

| Platform | Engine | Plays | Seeks | Changes quality | Plays in the iframe | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Chrome, desktop | hls.js | | | | | |
| Firefox, desktop | hls.js | | | | | |
| Safari, macOS | native | | | | | |
| Safari, iOS | native | | | | | |
| Chrome, Android | hls.js | | | | | |

## Results so far

Checked on 2026-11-28 in a Linux sandbox, with moto as the S3 and FFmpeg 6.1 standing in for a player. There was no browser or real device.

- `pnpm e2e`: **34/34 checks passed**. A 43 MiB, 24 s 720p test file went up in 3 equal 16 MiB parts and was processed in 8 s. FFmpeg, acting as an independent HLS client, followed the session playlist, fetched the key and decoded 8 s.
- The presigned part URLs carry no `x-amz-checksum` parameters. This is thanks to `requestChecksumCalculation: "WHEN_REQUIRED"` on the S3 client; without it, recent AWS SDK versions add checksum parameters that a browser upload cannot satisfy.
- A portrait 720x1280, 60 fps file with no audio came out as 360x640 (Main 3.1) and 720x1280 (Main 3.2). The `CODECS` attribute had no audio codec, and the file decoded.
- Refusals work: a key request without a session gets 401; an unknown, revoked or expired session, or another video's key, gets 403. A tampered, expired or wrongly signed embed token gets 401.

Still to check by hand:
- the browser upload against R2 (CORS and `ETag`);
- playback on the five platforms in the table above, especially native HLS on iOS fetching the key with the session in the URL;
- a real CDN in front of the media bucket.

## Notes for the real build

- Peak `BANDWIDTH` came out above the encoder's `maxrate` (3.1 Mb/s for a 3 Mb/s cap at 720p30), because it includes the VBV buffer and MPEG-TS overhead. Measuring it from the segments, as here, is the right approach.
- For 60 fps sources, decide whether the lower rungs should drop to 30 fps; check this against Apple's HLS authoring specification.
- With the player and the API on different hosts (`player.` and `api.`), `/play/*` and `/keys/*` need CORS for the player's origin when hls.js is used. Native HLS key requests are not subject to CORS.
- The API presigns every part at once. The real API should presign in batches (`POST /v1/uploads/{uid}/parts`).
