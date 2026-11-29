import type { PlayerEventName, PlayerJsMessage } from "@open-vod/embed-sdk";
import Hls from "hls.js";

function emitPlayerEvent(event: PlayerEventName, value?: unknown): void {
  if (window.parent === window) return;
  const message: PlayerJsMessage = {
    context: "player.js",
    version: "0.0.11",
    event,
    ...(value !== undefined ? { value } : {}),
  };
  window.parent.postMessage(JSON.stringify(message), "*");
}

const video = document.querySelector<HTMLVideoElement>("#video");
const params = new URLSearchParams(window.location.search);
const src = params.get("src");

if (video) {
  video.addEventListener("play", () => emitPlayerEvent("play"));
  video.addEventListener("pause", () => emitPlayerEvent("pause"));
  video.addEventListener("ended", () => emitPlayerEvent("ended"));
  video.addEventListener("timeupdate", () => {
    emitPlayerEvent("timeupdate", {
      seconds: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
    });
  });

  if (src) {
    if (Hls.isSupported()) {
      const hls = new Hls();
      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
    }
  }

  emitPlayerEvent("ready");
}
