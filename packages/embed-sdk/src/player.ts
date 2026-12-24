import {
  PLAYER_JS_CONTEXT,
  PLAYER_JS_VERSION,
  type PlayerEventName,
  type PlayerEventValues,
  type PlayerMethodName,
  readMessage,
  TOKEN_CONTEXT,
} from "./protocol.js";

export interface EmbedOptions {
  /** Start here, in seconds, instead of where the viewer stopped last time. */
  start?: number | undefined;
  /** Language of the player, "en" or "vi". The browser's language by default. */
  lang?: string | undefined;
}

/** Builds the address for the iframe from the `embed.url` of a video and a signed embed token. */
export function buildEmbedUrl(embedUrl: string, token: string, options: EmbedOptions = {}): string {
  const url = new URL(embedUrl);
  url.searchParams.set("token", token);
  if (options.start !== undefined) url.searchParams.set("start", String(options.start));
  if (options.lang !== undefined) url.searchParams.set("lang", options.lang);
  return url.toString();
}

export interface OpenVodPlayerOptions {
  /**
   * Gets a fresh embed token from your server. The player asks for one shortly before the old
   * token expires, so long videos keep playing.
   */
  refreshToken?: (() => Promise<string> | string) | undefined;
}

type Handler<E extends PlayerEventName> = (value: PlayerEventValues[E]) => void;

let nextId = 0;

/** Controls a player in an iframe and listens to it. */
export class OpenVodPlayer {
  /** Resolves when the player accepts commands. */
  readonly ready: Promise<void>;
  private readonly origin: string;
  private readonly callbacks = new Map<string, (value: unknown) => void>();
  private readonly listenerIds = new Map<PlayerEventName, Map<unknown, string>>();
  private readonly onMessage: (event: MessageEvent) => void;

  constructor(
    private readonly iframe: HTMLIFrameElement,
    private readonly options: OpenVodPlayerOptions = {},
  ) {
    this.origin = new URL(iframe.src).origin;
    let markReady: () => void;
    this.ready = new Promise((resolve) => {
      markReady = resolve;
    });

    this.onMessage = (event) => {
      if (event.source !== iframe.contentWindow || event.origin !== this.origin) return;
      const message = readMessage(event.data);
      if (!message) return;
      if (message.context === TOKEN_CONTEXT) {
        if (message.type === "token-request") void this.sendToken(message.id);
        return;
      }
      if (message.event === "ready") markReady();
      if (message.listener) this.callbacks.get(message.listener)?.(message.value);
    };
    window.addEventListener("message", this.onMessage);
    // A player that loaded before this script answers this with another "ready".
    this.send("addEventListener", "ready");
  }

  on<E extends PlayerEventName>(event: E, handler: Handler<E>): this {
    const listener = this.newId();
    this.callbacks.set(listener, handler as (value: unknown) => void);
    const ids = this.listenerIds.get(event) ?? new Map<unknown, string>();
    ids.set(handler, listener);
    this.listenerIds.set(event, ids);
    void this.ready.then(() => {
      if (this.callbacks.has(listener)) this.send("addEventListener", event, listener);
    });
    return this;
  }

  off<E extends PlayerEventName>(event: E, handler: Handler<E>): this {
    const ids = this.listenerIds.get(event);
    const listener = ids?.get(handler);
    if (listener) {
      ids!.delete(handler);
      this.callbacks.delete(listener);
      void this.ready.then(() => this.send("removeEventListener", event, listener));
    }
    return this;
  }

  play = () => this.command("play");
  pause = () => this.command("pause");
  mute = () => this.command("mute");
  unmute = () => this.command("unmute");
  /** 0 to 100. */
  setVolume = (volume: number) => this.command("setVolume", volume);
  setCurrentTime = (seconds: number) => this.command("setCurrentTime", seconds);
  setPlaybackRate = (rate: number) => this.command("setPlaybackRate", rate);

  getPaused = () => this.query<boolean>("getPaused");
  getMuted = () => this.query<boolean>("getMuted");
  getVolume = () => this.query<number>("getVolume");
  getDuration = () => this.query<number>("getDuration");
  getCurrentTime = () => this.query<number>("getCurrentTime");
  getPlaybackRate = () => this.query<number>("getPlaybackRate");

  /** Stops listening. Remove the iframe yourself. */
  destroy(): void {
    window.removeEventListener("message", this.onMessage);
    this.callbacks.clear();
    this.listenerIds.clear();
  }

  private newId(): string {
    nextId += 1;
    return `ovod-${nextId}`;
  }

  private send(method: PlayerMethodName, value?: unknown, listener?: string): void {
    this.iframe.contentWindow?.postMessage(
      JSON.stringify({
        context: PLAYER_JS_CONTEXT,
        version: PLAYER_JS_VERSION,
        method,
        value,
        listener,
      }),
      this.origin,
    );
  }

  private async command(method: PlayerMethodName, value?: unknown): Promise<void> {
    await this.ready;
    this.send(method, value);
  }

  private async query<T>(method: PlayerMethodName): Promise<T> {
    await this.ready;
    const listener = this.newId();
    return new Promise((resolve) => {
      this.callbacks.set(listener, (value) => {
        this.callbacks.delete(listener);
        resolve(value as T);
      });
      this.send(method, undefined, listener);
    });
  }

  private async sendToken(id: string): Promise<void> {
    if (!this.options.refreshToken) return;
    try {
      const token = await this.options.refreshToken();
      this.iframe.contentWindow?.postMessage(
        JSON.stringify({ context: TOKEN_CONTEXT, type: "token", id, token }),
        this.origin,
      );
    } catch (error) {
      // The player asks again by itself.
      console.warn("open-vod: could not get a new embed token", error);
    }
  }
}
