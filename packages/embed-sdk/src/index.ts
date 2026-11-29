export type PlayerEventName = "ready" | "play" | "pause" | "timeupdate" | "ended" | "error";

export type PlayerMethodName = "play" | "pause" | "setCurrentTime" | "setPlaybackRate";

export interface PlayerJsMessage {
  context: "player.js";
  version: string;
  event?: PlayerEventName;
  method?: PlayerMethodName;
  value?: unknown;
}

/** Sends a player.js protocol command to an embedded open-vod player iframe. */
export function sendPlayerCommand(
  iframe: HTMLIFrameElement,
  method: PlayerMethodName,
  value?: unknown,
  targetOrigin = "*",
): void {
  const payload: PlayerJsMessage = {
    context: "player.js",
    version: "0.0.11",
    method,
    ...(value !== undefined ? { value } : {}),
  };
  iframe.contentWindow?.postMessage(JSON.stringify(payload), targetOrigin);
}
