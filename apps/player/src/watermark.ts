const MOVE_EVERY_MS = 7_000;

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

/** Shows the viewer's own text over the video and keeps moving it to another place. */
export function showWatermark(container: HTMLElement, text: string): void {
  const element = document.createElement("div");
  element.className = "watermark";
  element.dataset.testid = "watermark";
  element.textContent = text;
  let current = -1;
  const move = (): void => {
    const step = 1 + Math.floor(Math.random() * (POSITIONS.length - 1));
    current = current < 0 ? step : (current + step) % POSITIONS.length;
    const [left, top] = POSITIONS[current]!;
    element.style.left = `${left}%`;
    element.style.top = `${top}%`;
  };
  move();
  container.append(element);
  window.setInterval(move, MOVE_EVERY_MS);
}
