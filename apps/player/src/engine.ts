import Hls, { type ErrorData, type LoadPolicy } from "hls.js";
import { createSessionLoader, type UnwrapKey } from "./loader.js";

export interface Quality {
  /** Position in the manifest. */
  index: number;
  name: string;
  height: number;
}

/** A sound track that viewers can choose. */
export interface AudioTrack {
  /** Position in the manifest. */
  index: number;
  /** BCP 47, or null when nobody knows. */
  language: string | null;
  label: string;
}

export type EngineError = "expired" | "revoked" | "unavailable" | "unsupported";

export interface Engine {
  name: "hls.js" | "native";
  /** Highest first. Empty when the browser does not let us choose. */
  qualities: Quality[];
  /** Null lets the player adapt to the connection. */
  setQuality(index: number | null): void;
  setAudioTrack(index: number): void;
  /** Starts loading media at this position. Until then only the manifest is loaded. */
  start(position: number): void;
  /** Tries again after an error, or after the session was extended. */
  recover(): void;
  /** The session was extended, and with it the signature of the segments. */
  renew(): void;
  /** How much of the video was loaded so far, or null when the browser does not tell. */
  loadedBytes(): number | null;
  /** Stops for good: nothing can be played after it. */
  stop(): void;
}

/** What a session gives the engine besides the address of the manifest. */
export interface EngineSession {
  manifestUrl: string;
  segmentQuery: string | null;
  expiresAt: string;
}

export interface EngineCallbacks {
  onQualities(qualities: Quality[]): void;
  /** The tracks to choose from, and the one that plays now. Called again when they change. */
  onAudioTracks(tracks: AudioTrack[], current: number): void;
  onError(error: EngineError): void;
}

/** iPads say they are Macs, but Macs have no touch screen. */
export function isIos(nav: Pick<Navigator, "userAgent" | "maxTouchPoints">): boolean {
  return (
    /iPhone|iPad|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
  );
}

// An API or CDN that restarts must not stop anyone's video, so retry for about a minute.
const retry = {
  maxNumRetry: 12,
  retryDelayMs: 500,
  maxRetryDelayMs: 8_000,
  shouldRetry: (
    config: { maxNumRetry: number } | null | undefined,
    count: number,
    isTimeout: boolean,
    response: { code?: number } | undefined,
  ): boolean => {
    const code = response?.code ?? 0;
    const isTemporary = isTimeout || code === 0 || code === 429 || code >= 500;
    return isTemporary && count < (config?.maxNumRetry ?? 0);
  },
};
const loadPolicy = (maxLoadTimeMs: number): LoadPolicy => ({
  default: {
    maxTimeToFirstByteMs: 10_000,
    maxLoadTimeMs,
    timeoutRetry: { ...retry, retryDelayMs: 0 },
    errorRetry: retry,
  },
});

function classify(data: ErrorData, session: EngineSession): EngineError {
  if (data.frag && data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR && session.segmentQuery) {
    // The CDN refused a segment. While the signature is still good, a new one would not help.
    const isExpired = Date.parse(session.expiresAt) <= Date.now();
    return isExpired && data.response?.code === 403 ? "expired" : "unavailable";
  }
  if (data.response?.code === 401) return "expired";
  if (data.response?.code === 403) return "revoked";
  return "unavailable";
}

function isStandingStill(data: ErrorData): boolean {
  return data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR && !data.fatal;
}

function createHlsJsEngine(
  video: HTMLVideoElement,
  session: EngineSession,
  callbacks: EngineCallbacks,
  unwrapKey: UnwrapKey | null,
): Engine {
  const { manifestUrl } = session;
  const hls = new Hls({
    ...(unwrapKey || session.segmentQuery
      ? { loader: createSessionLoader({ unwrapKey, segmentQuery: () => session.segmentQuery }) }
      : {}),
    autoStartLoad: false,
    // Playlists and keys come from our API; segments are large and may be slow.
    manifestLoadPolicy: loadPolicy(20_000),
    playlistLoadPolicy: loadPolicy(20_000),
    keyLoadPolicy: loadPolicy(20_000),
    fragLoadPolicy: loadPolicy(120_000),
    // How long the clock may stand still before hls.js reports it.
    detectStallWithCurrentTimeMs: 400,
  });
  let started = false;
  let startPosition = 0;
  let mediaRecoveries = 0;
  let loadedBytes = 0;

  const engine: Engine = {
    name: "hls.js",
    qualities: [],
    setQuality: (index) => {
      // Replaces what is already buffered ahead, without a pause in what is on screen.
      hls.nextLevel = index ?? -1;
    },
    setAudioTrack: (index) => {
      hls.audioTrack = index;
    },
    start: (position) => {
      if (started) return;
      started = true;
      startPosition = position;
      // Without a manifest there is nothing to load yet; MANIFEST_PARSED starts it then.
      if (hls.levels.length > 0) hls.startLoad(position);
    },
    recover: () => {
      if (hls.levels.length === 0) hls.loadSource(manifestUrl);
      else if (started) hls.startLoad();
    },
    // The loader takes the new signature from the session.
    renew: () => undefined,
    loadedBytes: () => loadedBytes,
    stop: () => hls.destroy(),
  };

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    engine.qualities = hls.levels
      .map((level, index) => ({ index, name: level.name || `${level.height}p`, height: level.height }))
      .sort((a, b) => b.height - a.height);
    callbacks.onQualities(engine.qualities);
    if (started) hls.startLoad(video.currentTime || startPosition);
  });
  hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, { audioTracks }) => {
    const tracks = audioTracks.map(({ lang, name }, index) => ({
      index,
      language: lang || null,
      label: name,
    }));
    callbacks.onAudioTracks(tracks, Math.max(0, audioTracks.findIndex((track) => track.default)));
  });
  hls.on(Hls.Events.FRAG_LOADED, (_event, { frag }) => {
    loadedBytes += frag.stats.loaded;
  });
  hls.on(Hls.Events.FRAG_BUFFERED, () => {
    mediaRecoveries = 0;
  });
  hls.on(Hls.Events.ERROR, (_event, data) => {
    // Safari 27 can stand still for ever when it has to seek before it has begun to play, which
    // hls.js does to skip the gap before the first frame. Another seek gets it going. hls.js will do
    // that itself from version 1.8, but late: https://github.com/video-dev/hls.js/pull/8240
    if (isStandingStill(data) && video.readyState >= video.HAVE_FUTURE_DATA) {
      video.currentTime += 0.1;
      return;
    }
    if (!data.fatal) return;
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 3) {
      mediaRecoveries += 1;
      hls.recoverMediaError();
      return;
    }
    callbacks.onError(
      data.type === Hls.ErrorTypes.NETWORK_ERROR ? classify(data, session) : "unavailable",
    );
  });
  hls.loadSource(manifestUrl);
  hls.attachMedia(video);
  return engine;
}

/** The part of the browser's list of sound tracks that we use. TypeScript does not know it. */
type NativeAudioTracks = Iterable<{ enabled: boolean; language: string; label: string }> &
  EventTarget;

function createNativeEngine(
  video: HTMLVideoElement,
  session: EngineSession,
  callbacks: EngineCallbacks,
): Engine {
  const { manifestUrl } = session;
  video.preload = "none";
  video.src = manifestUrl;
  const seekWhenPossible = (position: number): void => {
    if (position <= 0) return;
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = position;
    else {
      video.addEventListener("loadedmetadata", () => (video.currentTime = position), {
        once: true,
      });
    }
  };
  let started = false;
  let lastPosition = 0;
  video.addEventListener("timeupdate", () => {
    if (video.currentTime > 0) lastPosition = video.currentTime;
  });
  // Only Safari has these. It lists them once it has read the manifest, and again after a reload.
  const { audioTracks } = video as HTMLVideoElement & { audioTracks?: NativeAudioTracks };
  audioTracks?.addEventListener("addtrack", () => {
    const tracks = [...audioTracks];
    callbacks.onAudioTracks(
      tracks.map(({ language, label }, index) => ({
        index,
        language: language && language !== "und" ? language : null,
        label,
      })),
      Math.max(0, tracks.findIndex(({ enabled }) => enabled)),
    );
  });
  video.addEventListener("error", () => callbacks.onError("unavailable"));
  const reload = (shouldPlay: boolean): void => {
    const position = lastPosition;
    video.load();
    seekWhenPossible(position);
    if (shouldPlay) void video.play().catch(() => undefined);
  };
  return {
    name: "native",
    qualities: [],
    setQuality: () => undefined,
    setAudioTrack: (index) => {
      for (const [position, track] of [...(audioTracks ?? [])].entries()) {
        track.enabled = position === index;
      }
    },
    start: (position) => {
      if (started) return;
      started = true;
      seekWhenPossible(position);
    },
    recover: () => {
      if (video.error) reload(true);
    },
    // The system player reads a playlist once, so only a new one brings the new signature.
    renew: () => {
      if (started && session.segmentQuery && !video.ended) reload(!video.paused);
    },
    loadedBytes: () => null,
    stop: () => {
      video.removeAttribute("src");
      video.load();
    },
  };
}

/**
 * hls.js wherever it runs; the system player on iOS, for AirPlay and battery life. Only hls.js can
 * unwrap the keys of strict mode, so without it there is no engine then.
 */
export function createEngine(
  video: HTMLVideoElement,
  session: EngineSession,
  callbacks: EngineCallbacks,
  unwrapKey: UnwrapKey | null = null,
): Engine | null {
  const hasNative = video.canPlayType("application/vnd.apple.mpegurl") !== "";
  if (hasNative && !unwrapKey && (isIos(navigator) || !Hls.isSupported())) {
    return createNativeEngine(video, session, callbacks);
  }
  return Hls.isSupported() ? createHlsJsEngine(video, session, callbacks, unwrapKey) : null;
}
