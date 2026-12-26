import type { Chapter } from "@open-vod/sdk";
import { formatDuration } from "./format";
import { t } from "./i18n";

export const formatChapters = (chapters: readonly Chapter[]): string =>
  chapters.map(({ start, title }) => `${formatDuration(start)} ${title}`).join("\n");

/** Reads one chapter per line, such as "1:05 Practice". Throws an explanation of the first bad line. */
export function parseChapters(text: string): Chapter[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)\s+(?:[-–]\s+)?(.+)$/.exec(line);
      if (!match) {
        throw new Error(t('"{line}" must be a time and a title, such as "1:05 Practice"', { line }));
      };
      const [, hours = "0", minutes, seconds, title] = match;
      return { start: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds), title: title! };
    });
}
