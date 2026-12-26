import type { Collection, Video } from "@open-vod/sdk";
import { t } from "./i18n";

const byName = new Intl.Collator(undefined, { numeric: true });
const countVideos = (count: number): string =>
  count === 1 ? t("1 video") : t("{count} videos", { count });
const countCollections = (count: number): string =>
  count === 1 ? t("1 collection") : t("{count} collections", { count });

/** The collections right inside one, or at the top level: "Module 2" comes before "Module 10". */
export function childrenOf(
  collections: readonly Collection[],
  parentId: string | null,
): Collection[] {
  return collections
    .filter((collection) => collection.parentId === parentId)
    .sort((a, b) => byName.compare(a.name, b.name));
}

/** The way from the top level to a collection, which comes last. */
export function pathTo(collections: readonly Collection[], id: string | null): Collection[] {
  const found = collections.find((collection) => collection.id === id);
  return found ? [...pathTo(collections, found.parentId), found] : [];
}

export const pathText = (collections: readonly Collection[], id: string | null): string =>
  pathTo(collections, id)
    .map(({ name }) => name)
    .join(" / ");

/** Every collection, each followed by what is in it. `without` leaves out some, with all in them. */
export function collectionTree(
  collections: readonly Collection[],
  without: readonly string[] = [],
): { collection: Collection; depth: number }[] {
  const walk = (parentId: string | null, depth: number): { collection: Collection; depth: number }[] =>
    childrenOf(collections, parentId)
      .filter(({ id }) => !without.includes(id))
      .flatMap((collection) => [{ collection, depth }, ...walk(collection.id, depth + 1)]);
  return walk(null, 0);
}

/** For example ["2 collections", "1 video"]. */
export function contentsOf(collections: readonly Collection[], { id, videoCount }: Collection): string[] {
  const inside = childrenOf(collections, id).length;
  return [
    ...(inside ? [countCollections(inside)] : []),
    ...(videoCount ? [countVideos(videoCount)] : []),
  ];
}

/** The address of a collection, or of the top level, within a library. */
export const collectionPage = (id: string | null): string =>
  id ? `videos?collection=${id}` : "videos";

/** Something that is in a collection, or at the top level, and can move. */
export interface Placed {
  id: string;
  name: string;
  parentId: string | null;
  isCollection: boolean;
}
export const placedVideo = ({ id, title, collectionId }: Video): Placed => ({
  id,
  name: title,
  parentId: collectionId,
  isCollection: false,
});
export const placedCollection = ({ id, name, parentId }: Collection): Placed => ({
  id,
  name,
  parentId,
  isCollection: true,
});

/** Whether a move changes anything, and does not put a collection inside itself. */
export function canMove(
  items: readonly Placed[],
  target: string | null,
  collections: readonly Collection[],
): boolean {
  const isInsideItself = pathTo(collections, target).some(({ id }) => items.some((item) => item.id === id));
  return !isInsideItself && items.some(({ parentId }) => parentId !== target);
}

export const describeItems = (items: readonly Placed[]): string =>
  items.length === 1 ? `"${items[0]!.name}"` : countVideos(items.length);
