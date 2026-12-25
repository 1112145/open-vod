import type { Collection } from "@open-vod/sdk";

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "–";
  const total = Math.round(seconds);
  const parts = [Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, "0"));
  const hours = Math.floor(total / 3600);
  return hours > 0 ? `${hours}:${parts.join(":")}` : `${Number(parts[0])}:${parts[1]}`;
}

const number = new Intl.NumberFormat(undefined);
const amount = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
export const formatNumber = (value: number): string => number.format(value);

/** For people: "45 s", "12 min", "3 h 5 min", "1,250 h". */
export function formatWatchTime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 6000) return `${number.format(Math.round(minutes / 60))} h`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** In units of 1000, as storage and CDNs are billed. */
export function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB", "PB"];
  let unit = 0;
  while (bytes >= 999.5 && unit < units.length - 1) {
    bytes /= 1000;
    unit += 1;
  }
  return `${amount.format(bytes)} ${units[unit]}`;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const formatDate = (iso: string | null): string =>
  iso ? dateTime.format(new Date(iso)) : "Never";

export interface CollectionOption {
  id: string;
  label: string;
  collection: Collection;
}

/** Collections in tree order, labelled with their full path. */
export function collectionOptions(collections: readonly Collection[]): CollectionOption[] {
  const walk = (parentId: string | null, prefix: string): CollectionOption[] =>
    collections
      .filter((collection) => collection.parentId === parentId)
      .flatMap((collection) => {
        const label = `${prefix}${collection.name}`;
        return [{ id: collection.id, label, collection }, ...walk(collection.id, `${label} / `)];
      });
  return walk(null, "");
}
