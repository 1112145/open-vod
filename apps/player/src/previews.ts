import { type Chapter, chapterAt } from "./chapters.js";
import { formatTime } from "./time.js";

export interface PreviewTile {
  start: number;
  end: number;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function parseTime(text: string): number {
  return text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

export function parsePreviews(vtt: string): PreviewTile[] {
  const cue = /^([\d:.]+) --> ([\d:.]+)\n(\S+)#xywh=(\d+),(\d+),(\d+),(\d+)$/gm;
  return [...vtt.matchAll(cue)].map(([, start, end, url, x, y, width, height]) => ({
    start: parseTime(start!),
    end: parseTime(end!),
    url: url!,
    x: Number(x),
    y: Number(y),
    width: Number(width),
    height: Number(height),
  }));
}

/** Shows the time, and a small picture of it if there is one, above the pointer on the seek bar. */
export function attachPreviews(params: {
  controls: HTMLElement;
  seek: HTMLInputElement;
  getDuration: () => number;
  /** Null while the server has no pictures of the video. */
  previewsUrl: string | null;
  chapters: readonly Chapter[];
}): { renew: () => void } {
  const { controls, seek, getDuration, previewsUrl, chapters } = params;
  const box = document.createElement("div");
  box.className = "preview";
  box.hidden = true;
  const picture = document.createElement("div");
  picture.className = "preview-picture";
  const time = document.createElement("span");
  const chapter = document.createElement("span");
  chapter.className = "preview-chapter";
  box.append(picture, chapter, time);
  controls.append(box);

  let tiles: PreviewTile[] = [];
  let pointerX: number | null = null;
  let isRequested = false;
  // Only viewers who seek need them. Without pictures the time still shows.
  const load = async (): Promise<void> => {
    if (isRequested || !previewsUrl) return;
    isRequested = true;
    try {
      const response = await fetch(previewsUrl);
      if (!response.ok) throw new Error(String(response.status));
      tiles = parsePreviews(await response.text());
      if (pointerX !== null) show(pointerX);
    } catch {
      isRequested = false;
    }
  };

  const show = (clientX: number): void => {
    pointerX = clientX;
    const bar = seek.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (clientX - bar.left) / bar.width));
    const seconds = share * getDuration();
    time.textContent = formatTime(seconds);
    chapter.textContent = chapterAt(chapters, seconds)?.title ?? "";
    const tile = tiles.find(({ start, end }) => seconds >= start && seconds < end) ?? tiles.at(-1);
    picture.hidden = !tile;
    if (tile) {
      picture.style.width = `${tile.width}px`;
      picture.style.height = `${tile.height}px`;
      picture.style.backgroundImage = `url(${JSON.stringify(tile.url)})`;
      picture.style.backgroundPosition = `-${tile.x}px -${tile.y}px`;
    }
    box.hidden = false;
    const area = controls.getBoundingClientRect();
    const half = box.offsetWidth / 2;
    const middle = bar.left - area.left + share * bar.width;
    box.style.left = `${Math.min(area.width - half - 4, Math.max(half + 4, middle))}px`;
  };
  const hide = (): void => {
    pointerX = null;
    box.hidden = true;
  };

  seek.addEventListener("pointerenter", () => void load());
  seek.addEventListener("pointermove", (event) => show(event.clientX));
  seek.addEventListener("pointerdown", (event) => {
    void load();
    show(event.clientX);
  });
  // A mouse still points at the bar after a click; a finger does not.
  seek.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "mouse") hide();
  });
  seek.addEventListener("pointerleave", hide);
  seek.addEventListener("pointercancel", hide);
  return {
    // The addresses of the pictures may carry a signature that ends with the session.
    renew: () => {
      isRequested = false;
      if (pointerX !== null) void load();
    },
  };
}
