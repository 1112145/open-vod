import { type CollectionRow, isUniqueViolation, uuidv7, withTransaction } from "@open-vod/core";
import type { QueryExecutor } from "@open-vod/core";
import { Hono } from "hono";
import * as contract from "../contract/schemas.js";
import { ApiError, notFound, readBody, readIdParam, readQuery } from "../http.js";
import { requireLibrary } from "../principal.js";
import { collectionResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

async function assertCollectionExists(
  db: QueryExecutor,
  libraryId: string,
  id: string,
): Promise<void> {
  const res = await db.query("SELECT 1 FROM collections WHERE id = $1 AND library_id = $2", [
    id,
    libraryId,
  ]);
  if (res.rows.length === 0) throw notFound("collection");
}

async function withNameConflict<T>(
  fn: () => Promise<T>,
  message = "A collection with this name already exists here",
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, "name_taken", message);
    throw error;
  }
}

/** One change of the tree at a time: two could otherwise form a loop, or lose a branch. */
async function lockTree(tx: QueryExecutor, libraryId: string): Promise<void> {
  await tx.query("SELECT 1 FROM libraries WHERE id = $1 FOR UPDATE", [libraryId]);
}

export function createCollectionRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(c, pool, "read", "collection");
    const res = await pool.query<CollectionRow & { video_count: number }>(
      `SELECT c.*, (
         SELECT count(*)::int FROM videos v WHERE v.collection_id = c.id AND v.deleted_at IS NULL
       ) AS video_count
       FROM collections c
       WHERE c.library_id = $1
       ORDER BY lower(c.name), c.id`,
      [library.id],
    );
    return c.json({ collections: res.rows.map(collectionResource) });
  });

  routes.post("/", async (c) => {
    const library = await requireLibrary(c, pool, "create", "collection");
    const body = await readBody(c, contract.NewCollection);
    if (body.parentId) await assertCollectionExists(pool, library.id, body.parentId);
    const res = await withNameConflict(() =>
      pool.query<CollectionRow>(
        `INSERT INTO collections (id, library_id, parent_id, name) VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [uuidv7(), library.id, body.parentId ?? null, body.name],
      ),
    );
    return c.json({ collection: collectionResource(res.rows[0]!) }, 201);
  });

  routes.patch("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "update", "collection");
    const id = readIdParam(c, "collection");
    const body = await readBody(c, contract.CollectionChanges);
    const updated = await withNameConflict(() =>
      withTransaction(pool, async (tx) => {
        await lockTree(tx, library.id);
        await assertCollectionExists(tx, library.id, id);
        if (body.parentId) {
          await assertCollectionExists(tx, library.id, body.parentId);
          const loop = await tx.query(
            `WITH RECURSIVE ancestors AS (
               SELECT id, parent_id FROM collections WHERE id = $1
               UNION ALL
               SELECT c.id, c.parent_id FROM collections c JOIN ancestors a ON c.id = a.parent_id
             )
             SELECT 1 FROM ancestors WHERE id = $2`,
            [body.parentId, id],
          );
          if (loop.rows.length > 0) {
            throw new ApiError(
              409,
              "invalid_parent",
              "A collection cannot be moved into itself or into one of its sub-collections",
            );
          }
        }
        const res = await tx.query<CollectionRow>(
          `UPDATE collections SET
             name = COALESCE($2, name),
             parent_id = CASE WHEN $3 THEN $4::uuid ELSE parent_id END
           WHERE id = $1
           RETURNING *`,
          [id, body.name ?? null, body.parentId !== undefined, body.parentId ?? null],
        );
        return res.rows[0]!;
      }),
    );
    return c.json({ collection: collectionResource(updated) });
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "collection");
    const id = readIdParam(c, "collection");
    const { contents } = readQuery(c, contract.CollectionRemoval);
    await withNameConflict(
      () =>
        withTransaction(pool, async (tx) => {
          await lockTree(tx, library.id);
          const locked = await tx.query<CollectionRow>(
            "SELECT * FROM collections WHERE id = $1 AND library_id = $2 FOR UPDATE",
            [id, library.id],
          );
          const collection = locked.rows[0];
          if (!collection) throw notFound("collection");
          if (contents === "move_up") {
            // Frees its name first: a sub-collection with the same one may take its place.
            await tx.query("UPDATE collections SET name = id::text WHERE id = $1", [id]);
            await tx.query("UPDATE collections SET parent_id = $2 WHERE parent_id = $1", [
              id,
              collection.parent_id,
            ]);
            await tx.query(
              "UPDATE videos SET collection_id = $2 WHERE collection_id = $1 AND deleted_at IS NULL",
              [id, collection.parent_id],
            );
          }
          const used = await tx.query(
            `SELECT 1 FROM videos WHERE collection_id = $1 AND deleted_at IS NULL
             UNION ALL
             SELECT 1 FROM collections WHERE parent_id = $1
             LIMIT 1`,
            [id],
          );
          if (used.rows.length > 0) {
            throw new ApiError(
              409,
              "collection_not_empty",
              "Move or delete the videos and sub-collections in this collection first",
            );
          }
          // Deleted videos wait for their files to be purged; they no longer need the collection.
          await tx.query("UPDATE videos SET collection_id = NULL WHERE collection_id = $1", [id]);
          await tx.query("DELETE FROM collections WHERE id = $1", [id]);
        }),
      "A sub-collection would end up next to one with the same name. Rename one of them first",
    );
    return c.body(null, 204);
  });

  return routes;
}
