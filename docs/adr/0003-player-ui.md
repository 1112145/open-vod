# 0003. A thin custom player UI on hls.js

- Status: accepted
- Date: 2026-12-23
- Issue: [#28](https://github.com/1112145/open-vod/issues/28)

## Context

The embed player needs a quality menu, speeds, keyboard control, a watermark over the picture, Vietnamese and English, and the player.js protocol. It must play through hls.js with our own retry rules (and a custom key loader for strict mode in v0.2), and through native HLS on iOS. The alternative was the Video.js v10 skin with a custom hls.js configuration.

## Decision

Write the controls ourselves in plain TypeScript, without a framework, on top of the `<video>` element and hls.js. No proof of concept with Video.js was built; the decision rests on the requirements below.

## Why

- The controls are about 400 lines. A skin would still need our own menus, watermark layer and messages.
- We talk to hls.js directly, so retry policies, key loading and token refresh need no plugin interface.
- hls.js is the only runtime dependency, and the video element holds all state.

## Costs

- We maintain accessibility and touch behaviour ourselves.
- Themes (#49) must be built, not configured.
- On iPhones the system's own full screen shows the bare video. With a watermark the player therefore offers no full-screen button there.
