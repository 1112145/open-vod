# Browsers and devices

| Platform | Plays through | Tested |
| --- | --- | --- |
| Chrome and other Chromium browsers, desktop | hls.js | Every change |
| Firefox, desktop | hls.js | Every change |
| Chrome on Android | hls.js | Every change, in an emulated phone. By hand on a real one before a release |
| Safari on macOS | hls.js | By hand before a release |
| Safari on iOS 17.1 or newer | Native HLS | By hand before a release |
| Safari on iOS 16 | Native HLS | By hand before a release |

Safari cannot be automated without Apple hardware, so [`compatibility.feature`](../bdd/features/playback/compatibility.feature) skips its rows and says so.

## Good to know

- With a watermark, picture-in-picture is off, and iPhones get no full-screen button. Both would show the bare video without the watermark.
- On iOS the system player chooses the quality, so there is no quality menu.
- Videos are H.264 and AAC, up to 1080p and 60 frames per second.

## Checking a device by hand

You need an instance that the device reaches over HTTPS, with a video of at least five minutes in several qualities and with sound. Embed it on a page of an allowed site, with a watermark and a token that expires after two minutes.

1. The page shows the poster and a play button. Play: picture and sound start within a few seconds.
2. Jump forward, back, and close to the end. Each time playback goes on.
3. Watch for more than two minutes without touching anything. Playback does not stop when the token is renewed.
4. The watermark is over the picture and moves. It is still there in full screen, where the device offers it.
5. Change speed, and quality if there is a menu.
6. Lock the device for a minute, then go on.
7. Reload: playback starts where it stopped.
8. Open the page from a site that is not allowed: the player does not appear.

Write the device, its system version and the result into the release issue.
