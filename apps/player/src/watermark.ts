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

/** A random place other than the last two, so the watermark never just swaps between two. */
export function nextPosition(recent: readonly number[], random: () => number = Math.random): number {
  const choices = POSITIONS.map((_, index) => index).filter((index) => !recent.includes(index));
  return choices[Math.floor(random() * choices.length)]!;
}

/** Shows the viewer's own text over the video and keeps moving it to another place. */
export function showWatermark(container: HTMLElement, text: string): void {
  const element = document.createElement("div");
  element.className = "watermark";
  element.dataset.testid = "watermark";
  element.textContent = text;
  let recent: number[] = [];
  const move = (): void => {
    const next = nextPosition(recent);
    recent = [next, ...recent].slice(0, 2);
    const [left, top] = POSITIONS[next]!;
    element.style.left = `${left}%`;
    element.style.top = `${top}%`;
  };
  move();
  container.append(element);
  window.setInterval(move, MOVE_EVERY_MS);
}
