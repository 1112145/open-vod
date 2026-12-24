const SAVE_INTERVAL_SECONDS = 5;
/** Someone who stopped in the credits has seen the video, so it starts from the beginning. */
const FINISHED_BEFORE_END_SECONDS = 10;

export interface ResumeStore {
  load(): number | null;
  save(seconds: number, duration: number): void;
  clear(): void;
}

/** Remembers where a viewer stopped a video, in this browser. */
export function createResumeStore(
  videoId: string,
  viewerId: string,
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> = () => window.localStorage,
): ResumeStore {
  const key = `open-vod:position:${videoId}:${viewerId}`;
  // Browsers can refuse storage inside iframes; the player works without it.
  const attempt = <T>(use: () => T): T | null => {
    try {
      return use();
    } catch {
      return null;
    }
  };
  return {
    load: () => {
      const seconds = Number(attempt(() => storage().getItem(key)) ?? Number.NaN);
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    },
    save: (seconds, duration) => {
      if (seconds <= 0) return;
      if (duration > 0 && seconds >= duration - Math.min(FINISHED_BEFORE_END_SECONDS, duration / 10)) {
        attempt(() => storage().removeItem(key));
      } else {
        attempt(() => storage().setItem(key, seconds.toFixed(1)));
      }
    },
    clear: () => {
      attempt(() => storage().removeItem(key));
    },
  };
}

/** Saves while the video plays, when it stops and when the page goes away. */
export function trackPosition(video: HTMLVideoElement, store: ResumeStore): void {
  let saved = -Infinity;
  const save = (): void => {
    if (video.ended) return;
    saved = video.currentTime;
    store.save(video.currentTime, video.duration);
  };
  video.addEventListener("timeupdate", () => {
    if (Math.abs(video.currentTime - saved) >= SAVE_INTERVAL_SECONDS) save();
  });
  video.addEventListener("pause", save);
  video.addEventListener("ended", () => store.clear());
  window.addEventListener("pagehide", save);
}
