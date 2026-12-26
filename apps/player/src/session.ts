import type { CaptionSource } from "./captions.js";
import type { Chapter } from "./chapters.js";
import type { PlayerTheme } from "./theme.js";

/** What the page was asked to show, read from its address. */
export interface EmbedRequest {
  library: string;
  video: string;
  token: string;
  start: number | null;
  lang: string | null;
}

export function readEmbedRequest(location: Pick<Location, "pathname" | "search">): EmbedRequest {
  const [, , library = "", video = ""] = location.pathname.split("/");
  const params = new URLSearchParams(location.search);
  const start = Number(params.get("start") ?? Number.NaN);
  return {
    library,
    video,
    token: params.get("token") ?? "",
    start: Number.isFinite(start) && start >= 0 ? start : null,
    lang: params.get("lang"),
  };
}

export interface PlaySession {
  sessionToken: string;
  manifestUrl: string;
  /** The signature in the query of every segment, or null when the CDN asks for none. */
  segmentQuery: string | null;
  /** Unwraps the keys in strict mode. */
  keySecret: string | null;
  /** WebVTT that maps times to small pictures, or null while there are none. */
  previewsUrl: string | null;
  captions: CaptionSource[];
  expiresAt: string;
  viewerId: string;
  watermark: string | null;
  /** How often to report that the player is still open, or null when nobody counts. */
  heartbeatSeconds: number | null;
  /** The look that the owner of the library chose. */
  theme: PlayerTheme;
  video: {
    id: string;
    title: string;
    /** The title in other languages. */
    titles: Record<string, string>;
    durationSeconds: number | null;
    chapters: Chapter[];
    posterUrl: { webp: string; jpeg: string } | null;
  };
}

export class PlayError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function post<T>(url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PlayError("unavailable");
  }
  const json = (await response.json().catch(() => null)) as
    | (T & { error?: { code?: string } })
    | null;
  if (!response.ok || !json) throw new PlayError(json?.error?.code ?? "unavailable");
  return json;
}

function embedOrigin(): string | undefined {
  const ancestor = window.location.ancestorOrigins?.[0];
  if (ancestor) return ancestor;
  try {
    return new URL(document.referrer).origin;
  } catch {
    return undefined;
  }
}

export function createPlaySession(apiUrl: string, request: EmbedRequest): Promise<PlaySession> {
  const { library, video, token } = request;
  return post(`${apiUrl}/play/sessions`, { library, video, token, embedOrigin: embedOrigin() });
}

/** Extends the running session, so its addresses keep working. */
export function refreshPlaySession(
  apiUrl: string,
  session: PlaySession,
  token: string,
): Promise<Pick<PlaySession, "expiresAt" | "segmentQuery">> {
  return post(`${apiUrl}/play/sessions/refresh`, {
    sessionToken: session.sessionToken,
    video: session.video.id,
    token,
  });
}

/**
 * Tells the server that the player is still open, and when it closes, so that a library can limit
 * how many places one viewer watches in. `onRefused` gets the reason once the session has to stop.
 */
export function reportPresence(
  apiUrl: string,
  session: PlaySession,
  onRefused: (code: string) => void,
): void {
  if (!session.heartbeatSeconds) return;
  const { sessionToken, video } = session;
  const report = async (): Promise<void> => {
    try {
      await post(`${apiUrl}/play/sessions/heartbeat`, { sessionToken, video: video.id });
    } catch (error) {
      const code = error instanceof PlayError ? error.code : "";
      if (code !== "too_many_sessions" && code !== "session_revoked") return;
      window.clearInterval(timer);
      onRefused(code);
    }
  };
  const timer = window.setInterval(() => void report(), session.heartbeatSeconds * 1000);
  window.addEventListener("pagehide", () => {
    navigator.sendBeacon(`${apiUrl}/play/sessions/end`, JSON.stringify({ sessionToken }));
  });
  // The browser can bring the page back as it was.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void report();
  });
}

const MAX_LEAD_MS = 60_000;
const RETRY_MS = 5_000;

/** How long to wait before asking for a new token: one minute early, or halfway if that is later. */
export function refreshDelay(expiresAt: number, now: number): number {
  const remaining = expiresAt - now;
  return Math.max(0, remaining - Math.min(MAX_LEAD_MS, remaining / 2));
}

/** Asks for tokens in time and keeps the session, which it updates, alive. */
export function keepSessionAlive(params: {
  apiUrl: string;
  session: PlaySession;
  requestToken: () => Promise<string>;
  onRefreshed: () => void;
}): { refreshNow: () => void } {
  const { apiUrl, session, requestToken, onRefreshed } = params;
  let timer: number | undefined;
  let busy = false;

  const refresh = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    window.clearTimeout(timer);
    let delay = RETRY_MS;
    try {
      Object.assign(session, await refreshPlaySession(apiUrl, session, await requestToken()));
      const expiry = Date.parse(session.expiresAt);
      // A host page that answers with the old token would otherwise be asked without pause.
      delay = Math.max(RETRY_MS, refreshDelay(expiry, Date.now()));
      onRefreshed();
    } catch {
      // The host page may not support this, or be offline for a moment. Keep asking.
    } finally {
      busy = false;
      schedule(delay);
    }
  };
  const schedule = (delay: number): void => {
    window.clearTimeout(timer);
    // Browsers fire timers beyond 2^31 ms at once.
    timer = window.setTimeout(() => void refresh(), Math.min(delay, 2 ** 31 - 1));
  };
  schedule(refreshDelay(Date.parse(session.expiresAt), Date.now()));
  return { refreshNow: () => void refresh() };
}
