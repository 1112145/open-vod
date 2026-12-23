import {
  PLAYER_EVENTS,
  PLAYER_JS_CONTEXT,
  PLAYER_JS_VERSION,
  PLAYER_METHODS,
  type PlayerEventName,
  readMessage,
  TOKEN_CONTEXT,
  type TokenMessage,
} from "@open-vod/embed-sdk";

const TOKEN_TIMEOUT_MS = 10_000;

/** What the host page can do with the player. */
export interface PlayerCommands {
  play(): void;
  pause(): void;
  getPaused(): boolean;
  mute(): void;
  unmute(): void;
  getMuted(): boolean;
  setVolume(percent: number): void;
  getVolume(): number;
  getDuration(): number;
  setCurrentTime(seconds: number): void;
  getCurrentTime(): number;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
}

/** The player's side of the player.js protocol, plus requests for fresh tokens. */
export class HostBridge {
  private readonly listeners = new Map<string, Set<string | undefined>>();
  private readonly tokenRequests = new Map<string, (token: string) => void>();
  private commands: PlayerCommands | null = null;

  constructor() {
    window.addEventListener("message", (event) => {
      if (window.parent === window || event.source !== window.parent) return;
      const message = readMessage(event.data);
      if (!message) return;
      if (message.context === TOKEN_CONTEXT) {
        if (message.type === "token") this.tokenRequests.get(message.id)?.(String(message.token));
        return;
      }
      if (message.method) this.handle(message.method, message.value, message.listener);
    });
  }

  /** From now on commands are carried out. Tells the host page so. */
  announceReady(commands: PlayerCommands): void {
    this.commands = commands;
    this.sendReady();
  }

  /** Tells the host page, if it listens for this event. */
  emit(event: PlayerEventName, value?: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) this.send(event, value, listener);
  }

  requestToken(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (window.parent === window) {
        reject(new Error("There is no host page to ask"));
        return;
      }
      const id = crypto.randomUUID?.() ?? String(Math.random());
      const timer = window.setTimeout(() => {
        this.tokenRequests.delete(id);
        reject(new Error("The host page did not answer"));
      }, TOKEN_TIMEOUT_MS);
      this.tokenRequests.set(id, (token) => {
        window.clearTimeout(timer);
        this.tokenRequests.delete(id);
        resolve(token);
      });
      const message: TokenMessage = { context: TOKEN_CONTEXT, type: "token-request", id };
      window.parent.postMessage(JSON.stringify(message), "*");
    });
  }

  private sendReady(listener?: string): void {
    // The query holds the token, which is none of the other frames' business.
    const src = `${window.location.origin}${window.location.pathname}`;
    this.send("ready", { src, events: PLAYER_EVENTS, methods: PLAYER_METHODS }, listener);
  }

  private handle(method: string, value: unknown, listener: string | undefined): void {
    if (method === "addEventListener") {
      const event = String(value);
      const ids = this.listeners.get(event) ?? new Set();
      this.listeners.set(event, ids.add(listener));
      if (event === "ready" && this.commands) this.sendReady(listener);
      return;
    }
    if (method === "removeEventListener") {
      const event = String(value);
      if (listener === undefined) this.listeners.delete(event);
      else this.listeners.get(event)?.delete(listener);
      return;
    }
    if (!this.commands || !Object.hasOwn(this.commands, method)) return;
    const command = this.commands[method as keyof PlayerCommands] as (value?: unknown) => unknown;
    if (method.startsWith("set")) {
      const number = Number(value);
      if (Number.isFinite(number)) command(number);
      return;
    }
    const result = command();
    if (method.startsWith("get")) this.send(method, result, listener);
  }

  private send(event: string, value: unknown, listener: string | undefined): void {
    if (window.parent === window) return;
    window.parent.postMessage(
      JSON.stringify({
        context: PLAYER_JS_CONTEXT,
        version: PLAYER_JS_VERSION,
        event,
        value,
        listener,
      }),
      "*",
    );
  }
}
