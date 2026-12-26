import type { DailyStats, WatchStats } from "@open-vod/sdk";
import { formatLocale, type Message } from "./i18n";
import { formatBytes, formatNumber, formatWatchTime } from "./format";

export type Measure = keyof WatchStats;

export const MEASURES: { name: Measure; label: Message; format: (value: number) => string }[] = [
  { name: "views", label: "Views", format: formatNumber },
  { name: "watchedSeconds", label: "Watch time", format: formatWatchTime },
  { name: "loadedBytes", label: "Data", format: formatBytes },
];

/** The last days, up to today, as the API counts them: in UTC. */
export function lastDays(count: number): { from: string; to: string } {
  const now = Date.now();
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  return { from: day(now - (count - 1) * 86_400_000), to: day(now) };
}

export interface Bar {
  label: string;
  stats: WatchStats;
}

const MAX_BARS = 92;

/** One bar for each day, or for each month when there are too many days to tell apart. */
export function toBars(days: readonly DailyStats[]): Bar[] {
  if (days.length <= MAX_BARS) {
    const dayLabel = new Intl.DateTimeFormat(formatLocale(), {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    return days.map((stats) => ({ label: dayLabel.format(new Date(stats.day)), stats }));
  }
  const monthLabel = new Intl.DateTimeFormat(formatLocale(), {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const months = new Map<string, Bar>();
  for (const day of days) {
    const month = day.day.slice(0, 7);
    const bar = months.get(month) ?? {
      label: monthLabel.format(new Date(day.day)),
      stats: { views: 0, watchedSeconds: 0, loadedBytes: 0 },
    };
    for (const { name } of MEASURES) bar.stats[name] += day[name];
    months.set(month, bar);
  }
  return [...months.values()];
}

/** The top of the axis: a round number in the unit that people read there. */
export function axisTop(highest: number, measure: Measure): number {
  const unit =
    measure === "watchedSeconds" ? (highest >= 7200 ? 3600 : highest >= 120 ? 60 : 1) : 1;
  const value = Math.max(highest / unit, measure === "views" ? 2 : Number.MIN_VALUE);
  if (highest <= 0) return measure === "views" ? 2 : measure === "watchedSeconds" ? 120 : 1000;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 6, 8, 10].find((step) => step * power >= value)! * power * unit;
}
