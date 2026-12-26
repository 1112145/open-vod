# Embedding

A video plays on your site when three things are true:

1. The site's address is in **Settings → Sites that may embed the player**, for example `https://learn.example.com`.
2. The video is ready.
3. The iframe's address carries an **embed token** that your server signed for this viewer.

```html
<iframe
  src="https://player.vod.example.com/embed/default/VIDEO_ID?token=TOKEN"
  allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
  allowfullscreen
  height="600px"
  style="display: block; width: 100%; border: 0;"
></iframe>
```

The dashboard has this code ready for every video, with `{token}` in place of the token.

The player takes the full width and is 600 pixels high. To follow the shape of the video instead, remove `height` and add `aspect-ratio: 16 / 9` to `style`.

## Sign a token

The token is a JWT signed with HS256. Find the secret and its key ID in **Settings → Embed secret**. Keep them on your server.

| | Field | Meaning |
| --- | --- | --- |
| Header | `alg` | `HS256` |
| Header | `kid` | Key ID of the embed secret |
| Claim | `vid` | Video ID |
| Claim | `sub` | The viewer's ID in your system, up to 255 characters |
| Claim | `exp` | Expiry, in seconds since 1970 |
| Claim | `wm` | Optional watermark text, up to 200 characters |

Before you sign, check that this viewer may watch this video. open-vod cannot know that.

**Node.js**, without a library:

```js
import { createHmac } from "node:crypto";

function embedToken(videoId, viewer) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT", kid: process.env.OPEN_VOD_KID });
  const claims = encode({
    vid: videoId,
    sub: viewer.id,
    wm: viewer.email,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const signature = createHmac("sha256", process.env.OPEN_VOD_SECRET)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return `${header}.${claims}.${signature}`;
}
```

**PHP**, without a library:

```php
function embed_token(string $videoId, string $viewerId, string $watermark): string {
    $encode = fn (string $data): string => rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    $header = $encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT', 'kid' => getenv('OPEN_VOD_KID')]));
    $claims = $encode(json_encode([
        'vid' => $videoId,
        'sub' => $viewerId,
        'wm' => $watermark,
        'exp' => time() + 3600,
    ]));
    $signature = $encode(hash_hmac('sha256', "$header.$claims", getenv('OPEN_VOD_SECRET'), true));
    return "$header.$claims.$signature";
}
```

**Python**, with [PyJWT](https://pyjwt.readthedocs.io):

```python
import os
import time

import jwt

def embed_token(video_id: str, viewer_id: str, watermark: str) -> str:
    claims = {"vid": video_id, "sub": viewer_id, "wm": watermark, "exp": int(time.time()) + 3600}
    return jwt.encode(
        claims, os.environ["OPEN_VOD_SECRET"], algorithm="HS256", headers={"kid": os.environ["OPEN_VOD_KID"]}
    )
```

## Options in the address

| Parameter | Meaning |
| --- | --- |
| `token` | The embed token |
| `start` | Start at this second, instead of where the viewer stopped last time |
| `lang` | A language such as `en`, `vi` or `ja`. The controls are in English or Vietnamese; the [title and the sound](admin-guide.md) are in this language when the video has them. By default, controls and title follow the browser, and the sound is the usual one |

## Control the player

The player speaks the [player.js](https://github.com/embedly/player.js) protocol, so tools that know it work without more code. This repository also has a small typed library, [`packages/embed-sdk`](../packages/embed-sdk). It is not on npm yet: build it with `pnpm --filter @open-vod/embed-sdk build` and copy it into your project.

```js
import { OpenVodPlayer } from "@open-vod/embed-sdk";

const player = new OpenVodPlayer(document.querySelector("iframe"), {
  refreshToken: async () => (await fetch("/my-embed-token?video=VIDEO_ID")).text(),
});

player.on("timeupdate", ({ seconds, duration }) => saveProgress(seconds / duration));
player.on("ended", () => markAsWatched());
await player.setCurrentTime(60);
await player.play();
```

- **Events:** `ready`, `play`, `pause`, `ended`, `timeupdate`, `seeked`, `error`
- **Commands:** `play`, `pause`, `mute`, `unmute`, `setVolume` (0–100), `setCurrentTime`, `setPlaybackRate`
- **Questions:** `getPaused`, `getMuted`, `getVolume`, `getDuration`, `getCurrentTime`, `getPlaybackRate`

Browsers may block `play()` until the viewer has clicked somewhere on your page.

## Long videos

Playback stops when the token expires. With `refreshToken`, the player asks your page for a new token about a minute before that, and playback goes on. Without it, give tokens at least the length of the video. No session lasts longer than `PLAYBACK_SESSION_MAX_TTL`, 24 hours by default.

## Native apps

An app needs no iframe. Your backend creates a session, and the app gives its address to the player of the system: see [Native apps](native-apps.md).

## When the player does not appear

| What you see | Reason |
| --- | --- |
| The browser refuses to show the frame | The site is not in the allowed list, or its address differs, for example in `http` or `www` |
| "This link does not give access…" | The token is signed with another secret or for another video |
| "This device cannot play protected video…" | The library uses [strict mode](security.md#strict-mode), and the device is too old for it |
| "Your access has expired…" | The token expired. Check the clock of your server |
| Picture missing, errors about CORS in the console | The media bucket or CDN does not send `Access-Control-Allow-Origin`: see [CDN delivery](cdn.md) |
