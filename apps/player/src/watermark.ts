const MOVE_EVERY_MS = 7_000;
const RESTORE_EVERY_MS = 500;

/** Centres of the watermark, in percent. Kept away from the edges, where cropping is easy. */
const POSITIONS = [
  [25, 20],
  [50, 20],
  [75, 20],
  [25, 45],
  [75, 45],
  [25, 70],
  [50, 70],
  [75, 70],
] as const;

/** A random place other than the last two, so the watermark never just swaps between two. */
export function nextPosition(recent: readonly number[], random: () => number = Math.random): number {
  const choices = POSITIONS.map((_, index) => index).filter((index) => !recent.includes(index));
  return choices[Math.floor(random() * choices.length)]!;
}

// On the element itself and important, so that no rule in a style sheet can hide it.
const STYLE = `
  all: initial;
  position: absolute;
  transform: translate(-50%, -50%);
  max-width: 45%;
  overflow-wrap: anywhere;
  text-align: center;
  font: clamp(12px, 2.2vw, 22px) system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: rgb(255 255 255 / 45%);
  text-shadow: 0 0 3px rgb(0 0 0 / 70%);
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
`.replaceAll(";", " !important;");

/**
 * Shows the viewer's own text over the video and keeps moving it to another place. A viewer can
 * remove or change it with the browser's developer tools, so it is put right twice a second.
 */
export function showWatermark(video: HTMLVideoElement, text: string): void {
  const element = document.createElement("div");
  element.dataset.testid = "watermark";
  let recent: number[] = [];
  const restore = (): void => {
    const [left, top] = POSITIONS[recent[0]!]!;
    element.textContent = text;
    element.style.cssText = `${STYLE} left: ${left}% !important; top: ${top}% !important;`;
    if (video.nextSibling !== element) video.after(element);
  };
  const move = (): void => {
    recent = [nextPosition(recent), ...recent].slice(0, 2);
    restore();
  };
  move();
  window.setInterval(move, MOVE_EVERY_MS);
  window.setInterval(restore, RESTORE_EVERY_MS);
}
