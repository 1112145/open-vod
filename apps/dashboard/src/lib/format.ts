import type { Collection } from "@open-vod/sdk";

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "–";
  const total = Math.round(seconds);
  const parts = [Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, "0"));
  const hours = Math.floor(total / 3600);
  return hours > 0 ? `${hours}:${parts.join(":")}` : `${Number(parts[0])}:${parts[1]}`;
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
