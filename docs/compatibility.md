# Browsers and devices

| Platform | Plays through | Tested in |
| --- | --- | --- |
| Chrome and other Chromium browsers, desktop | hls.js | Chromium |
| Firefox, desktop | hls.js | Firefox |
| Safari on macOS | hls.js | Safari on a Mac |
| Chrome on Android | hls.js | Chrome in an emulator of Android 16 |
| Safari on iOS and iPadOS 17.1 or newer | Native HLS | Safari in simulators of an iPhone and an iPad |
| Safari on iOS 16 | Native HLS | Safari in a simulator of an iPhone with iOS 16.4 |

[`compatibility.feature`](../bdd/features/playback/compatibility.feature) says what works on all of them. Chromium and Firefox run it for every change. The others run it for every change to playback and once a week, because browsers change too; [`devices.yml`](../.github/workflows/devices.yml) starts them.

## Good to know

- With a watermark, picture-in-picture is off, and iPhones get no full-screen button. Both would show the bare video without the watermark.
- On iOS the system player chooses the quality, so there is no quality menu.
- Videos are H.264 and AAC, up to 1080p and 60 frames per second.

## With strict mode

[Strict mode](security.md#strict-mode) always plays through hls.js, because the system player of iOS cannot unwrap keys. iPhones and iPads then need iOS 17.1 or newer, whose Safari has Managed Media Source. Older ones, and browsers without Media Source, show a message instead of the video. The same tests cover this in [`strict_mode.feature`](../bdd/features/protection/strict_mode.feature).

## Checking a device by hand

An emulator has the software of a device, but not its decoder, its loudspeaker or its lock screen. So somebody checks an iPhone and an Android phone before a release.

You need an instance that the device reaches over HTTPS, with a video of at least five minutes in several qualities and with sound. Embed it on a page of an allowed site, with a watermark and a token that expires after two minutes.

1. The page shows the poster and a play button. Play: picture and sound start within a few seconds.
2. Jump forward and back. Each time playback goes on, with sound.
3. Watch for more than two minutes without touching anything. Playback does not stop when the token is renewed.
4. The watermark is over the picture and moves. It is still there in full screen, where the device offers it.
5. Change speed, and quality if there is a menu.
6. Lock the device for a minute, then go on.

Write the device, its system version and the result into the release issue.
