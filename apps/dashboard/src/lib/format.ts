import { formatLocale, t } from "./i18n";

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "–";
  const total = Math.round(seconds);
  const parts = [Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, "0"));
  const hours = Math.floor(total / 3600);
  return hours > 0 ? `${hours}:${parts.join(":")}` : `${Number(parts[0])}:${parts[1]}`;
}

export const formatNumber = (value: number): string => value.toLocaleString(formatLocale());

/** For people: "45 s", "12 min", "3 h 5 min", "1,250 h". */
export function formatWatchTime(seconds: number): string {
  if (seconds < 60) return t("{count} s", { count: Math.round(seconds) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("{count} min", { count: minutes });
  if (minutes >= 6000) return t("{count} h", { count: formatNumber(Math.round(minutes / 60)) });
  const hours = t("{count} h", { count: Math.floor(minutes / 60) });
  return minutes % 60 ? `${hours} ${t("{count} min", { count: minutes % 60 })}` : hours;
}

/** In units of 1000, as storage and CDNs are billed. */
export function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB", "PB"];
  let unit = 0;
  while (bytes >= 999.5 && unit < units.length - 1) {
    bytes /= 1000;
    unit += 1;
  }
  const amount = bytes.toLocaleString(formatLocale(), { maximumSignificantDigits: 3 });
  return `${amount} ${units[unit]}`;
}

export const formatDate = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" })
    : t("Never");
