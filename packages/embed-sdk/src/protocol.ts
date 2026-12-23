/** Messages between a host page and the player: the player.js protocol, and one for tokens. */

export const PLAYER_JS_CONTEXT = "player.js";
export const PLAYER_JS_VERSION = "0.0.11";
export const TOKEN_CONTEXT = "open-vod";

export const PLAYER_EVENTS = [
  "ready",
  "play",
  "pause",
  "ended",
  "timeupdate",
  "seeked",
  "error",
] as const;
export type PlayerEventName = (typeof PLAYER_EVENTS)[number];

export const PLAYER_METHODS = [
  "play",
  "pause",
  "getPaused",
  "mute",
  "unmute",
  "getMuted",
  "setVolume",
  "getVolume",
  "getDuration",
  "setCurrentTime",
  "getCurrentTime",
  // Not part of player.js itself:
  "setPlaybackRate",
  "getPlaybackRate",
  "addEventListener",
  "removeEventListener",
] as const;
export type PlayerMethodName = (typeof PLAYER_METHODS)[number];

export interface PlayerTime {
  seconds: number;
  duration: number;
}

export interface PlayerEventValues {
  ready: { src: string; events: string[]; methods: string[] };
  play: undefined;
  pause: undefined;
  ended: undefined;
  seeked: undefined;
  timeupdate: PlayerTime;
  error: { code: string; msg: string };
}

export interface PlayerJsMessage {
  context: typeof PLAYER_JS_CONTEXT;
  version: string;
  /** From the player: an event, or the name of the getter it answers. */
  event?: string | undefined;
  /** From the host page. */
  method?: string | undefined;
  value?: unknown;
  /** Chosen by the host page and sent back with every matching event or answer. */
  listener?: string | undefined;
}

/** The player asks for a new embed token, and the host page answers with the same `id`. */
export type TokenMessage =
  | { context: typeof TOKEN_CONTEXT; type: "token-request"; id: string }
  | { context: typeof TOKEN_CONTEXT; type: "token"; id: string; token: string };

/** Reads a message of either kind. player.js sends JSON strings, some libraries send objects. */
export function readMessage(data: unknown): PlayerJsMessage | TokenMessage | null {
  let message = data;
  if (typeof data === "string") {
    try {
      message = JSON.parse(data);
    } catch {
      return null;
    }
  }
  const context = (message as { context?: unknown } | null)?.context;
  return context === PLAYER_JS_CONTEXT || context === TOKEN_CONTEXT
    ? (message as PlayerJsMessage | TokenMessage)
    : null;
}
