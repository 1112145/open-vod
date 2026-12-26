import "./style.css";
import { audioChoice, pickAudioTrack } from "./audio.js";
import { HostBridge } from "./bridge.js";
import { createEngine, type EngineCallbacks } from "./engine.js";
import { type Messages, pickLanguage } from "./i18n.js";
import { pickTitle } from "./languages.js";
import { reportProgress } from "./progress.js";
import { createResumeStore, trackPosition } from "./resume.js";
import { createUnwrapKey } from "./loader.js";
import {
  createPlaySession,
  type EmbedRequest,
  keepSessionAlive,
  PlayError,
  type PlaySession,
  readEmbedRequest,
  reportPresence,
} from "./session.js";
import { applyTheme } from "./theme.js";
import { hideMessage, PlayerUi, showMessage } from "./ui.js";
import { showWatermark } from "./watermark.js";

declare global {
  interface Window {
    __OPEN_VOD__?: { apiUrl?: string };
  }
}

const PROCESSING_POLL_MS = 10_000;
const RETRYABLE = new Set(["unavailable", "internal_error", "too_many_sessions"]);
const MIN_RATE = 0.25;
const MAX_RATE = 4;

const root = document.querySelector<HTMLElement>("#player")!;
const apiUrl = (window.__OPEN_VOD__?.apiUrl || "http://localhost:3000").replace(/\/+$/, "");
const bridge = new HostBridge();

function errorText(code: string, messages: Messages): string {
  const texts: Record<string, string> = {
    video_not_ready: messages.processing,
    video_failed: messages.failed,
    video_not_found: messages.notFound,
    invalid_token: messages.notAllowed,
    video_mismatch: messages.notAllowed,
    invalid_request: messages.notAllowed,
    token_expired: messages.expired,
    expired: messages.expired,
    revoked: messages.revoked,
    session_revoked: messages.revoked,
    too_many_sessions: messages.tooManySessions,
    unsupported: messages.unsupported,
    unsupported_protected: messages.unsupportedProtected,
  };
  return texts[code] ?? messages.unavailable;
}

function reportError(code: string, messages: Messages, retry?: () => void): void {
  const text = errorText(code, messages);
  showMessage(root, text, retry ? { label: messages.retry, run: retry } : undefined);
  bridge.emit("error", { code, msg: text });
}

function startPlayer(request: EmbedRequest, session: PlaySession, messages: Messages): void {
  document.title = pickTitle(session.video, request.lang ?? navigator.languages[0]);
  applyTheme(root, session.theme);
  const duration = session.video.durationSeconds ?? 0;
  const video = document.createElement("video");
  video.playsInline = true;
  const poster = session.video.posterUrl?.jpeg;
  if (poster) video.poster = poster;
  root.append(video);
  if (session.watermark) showWatermark(video, session.watermark);

  const resume = createResumeStore(session.video.id, session.viewerId);
  let startAt = Math.min(request.start ?? resume.load() ?? 0, duration || Infinity);
  let started = false;

  const play = (): void => {
    if (!started) {
      started = true;
      engine?.start(startAt);
    }
    // Browsers refuse sound without a click; the play button is still there then.
    void video.play().catch(() => undefined);
  };
  const seek = (seconds: number): void => {
    const end = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    const target = Math.min(Math.max(0, seconds), end || Infinity);
    if (!started) {
      started = true;
      startAt = target;
      engine?.start(target);
    }
    video.currentTime = target;
  };

  let retryAfterRefresh = false;
  let chosenAudio: number | null = null;
  const callbacks: EngineCallbacks = {
    onQualities: (qualities) => ui.setQualities(qualities),
    onAudioTracks: (tracks, current) => {
      // The list comes again when the player reloads, and the choice has to survive that.
      const picked =
        chosenAudio ??
        pickAudioTrack(tracks, { chosen: audioChoice.load(), requested: request.lang })?.index ??
        current;
      const index = tracks[picked] ? picked : current;
      if (index !== current) engine?.setAudioTrack(index);
      ui.setAudioTracks(tracks, index);
    },
    onError: (error) => {
      if (error === "expired" && !retryAfterRefresh) {
        // Ask once more before giving up: the host page may have been asleep.
        retryAfterRefresh = true;
        keepAlive.refreshNow();
      }
      const canRetry = error === "unavailable";
      reportError(error, messages, canRetry ? () => engine?.recover() : undefined);
    },
  };
  const engine = createEngine(
    video,
    session,
    callbacks,
    session.keySecret ? createUnwrapKey(session.keySecret) : null,
  );
  const ui = new PlayerUi({
    root,
    video,
    messages,
    duration,
    startAt,
    previewsUrl: session.previewsUrl,
    captions: session.captions,
    chapters: session.video.chapters,
    allowBareVideo: !session.watermark,
    onPlay: play,
    onSeek: seek,
    onQuality: (index) => engine?.setQuality(index),
    onAudioTrack: (index) => {
      chosenAudio = index;
      engine?.setAudioTrack(index);
    },
  });
  if (!engine) {
    reportError(session.keySecret ? "unsupported_protected" : "unsupported", messages);
    return;
  }
  root.dataset.engine = engine.name;
  trackPosition(video, resume);

  const keepAlive = keepSessionAlive({
    apiUrl,
    session,
    requestToken: () => bridge.requestToken(),
    onRefreshed: () => {
      ui.renew();
      if (!retryAfterRefresh) {
        engine.renew();
        return;
      }
      retryAfterRefresh = false;
      hideMessage(root);
      engine.recover();
    },
  });

  reportPresence(apiUrl, session, (code) => {
    video.pause();
    engine.stop();
    reportError(code, messages, code === "too_many_sessions" ? () => location.reload() : undefined);
  });

  reportProgress({ apiUrl, session, video, loadedBytes: () => engine.loadedBytes() });

  const time = () => ({
    seconds: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : duration,
  });
  for (const event of ["play", "pause", "ended", "seeked"] as const) {
    video.addEventListener(event, () => bridge.emit(event));
  }
  video.addEventListener("timeupdate", () => bridge.emit("timeupdate", time()));
  bridge.announceReady({
    play,
    pause: () => video.pause(),
    getPaused: () => video.paused,
    mute: () => void (video.muted = true),
    unmute: () => void (video.muted = false),
    getMuted: () => video.muted,
    setVolume: (percent) => void (video.volume = Math.min(1, Math.max(0, percent / 100))),
    getVolume: () => Math.round(video.volume * 100),
    getDuration: () => time().duration,
    setCurrentTime: seek,
    getCurrentTime: () => video.currentTime,
    setPlaybackRate: (rate) =>
      void (video.playbackRate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate))),
    getPlaybackRate: () => video.playbackRate,
  });
}

async function open(request: EmbedRequest, messages: Messages): Promise<void> {
  try {
    const session = await createPlaySession(apiUrl, request);
    hideMessage(root);
    startPlayer(request, session, messages);
  } catch (error) {
    const code = error instanceof PlayError ? error.code : "unavailable";
    if (!(error instanceof PlayError)) console.error(error);
    const retry = (): void => void open(request, messages);
    reportError(code, messages, RETRYABLE.has(code) ? retry : undefined);
    if (code === "video_not_ready") window.setTimeout(retry, PROCESSING_POLL_MS);
  }
}

const request = readEmbedRequest(window.location);
const { lang, messages } = pickLanguage(request.lang, navigator.languages);
document.documentElement.lang = lang;
void open(request, messages);
