import type { OpenVodClient } from "@open-vod/sdk";

/** Finds or creates the collection for a path of sub-folders, one request at a time. */
export async function createCollectionResolver(
  client: OpenVodClient,
): Promise<(folders: readonly string[]) => Promise<string | null>> {
  const keyOf = (parentId: string | null, name: string): string => `${parentId ?? ""}/${name}`;
  const known = new Map(
    (await client.collections.list()).map((c) => [keyOf(c.parentId, c.name), c.id]),
  );
  let previous: Promise<unknown> = Promise.resolve();

  const resolve = async (folders: readonly string[]): Promise<string | null> => {
    let parentId: string | null = null;
    for (const name of folders) {
      const key = keyOf(parentId, name);
      let id = known.get(key);
      if (!id) {
        id = (await client.collections.create({ name, parentId })).id;
        known.set(key, id);
      }
      parentId = id;
    }
    return parentId;
  };

  return (folders) => {
    const result = previous.then(() => resolve(folders));
    previous = result.catch(() => undefined);
    return result;
  };
}
