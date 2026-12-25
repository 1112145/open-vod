import type { PlaySession } from "./session.js";

const REPORT_INTERVAL_MS = 30_000;
/** Longer gaps mean that the computer slept or the page was frozen. */
const MAX_GAP_MS = 3_000;

/** Measures how long a video really plays: pauses, waiting and jumps do not count. */
export function createWatchClock(): {
  tick(now: number, position: number, isPlaying: boolean): void;
  seconds(): number;
} {
  let total = 0;
  let last: { now: number; position: number } | null = null;
  return {
    tick: (now, position, isPlaying) => {
      const gap = last ? now - last.now : 0;
      if (last && isPlaying && position !== last.position && gap <= MAX_GAP_MS) total += gap;
      last = isPlaying ? { now, position } : null;
    },
    seconds: () => total / 1000,
  };
}

/** Tells the server how much was watched: now and then, at a pause, and when the page goes away. */
export function reportProgress(params: {
  apiUrl: string;
  session: PlaySession;
  video: HTMLVideoElement;
  loadedBytes: () => number | null;
}): void {
  const { apiUrl, session, video, loadedBytes } = params;
  const clock = createWatchClock();
  const tick = (): void => clock.tick(performance.now(), video.currentTime, !video.paused);
  let reported = "";

  const report = (): void => {
    const watchedSeconds = Math.round(clock.seconds() * 10) / 10;
    const body = JSON.stringify({
      sessionToken: session.sessionToken,
      video: session.video.id,
      watchedSeconds,
      loadedBytes: loadedBytes(),
      height: video.videoHeight || null,
    });
    if (watchedSeconds === 0 || body === reported) return;
    reported = body;
    // As text it needs no preflight request, and `keepalive` lets it outlive the page.
    fetch(`${apiUrl}/play/sessions/progress`, { method: "POST", body, keepalive: true }).catch(
      // The next report has everything again.
      () => (reported = ""),
    );
  };

  for (const event of ["playing", "timeupdate"]) video.addEventListener(event, tick);
  for (const event of ["pause", "ended"]) {
    video.addEventListener(event, () => {
      clock.tick(performance.now(), video.currentTime, false);
      report();
    });
  }
  window.setInterval(report, REPORT_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") report();
  });
  window.addEventListener("pagehide", report);
}
