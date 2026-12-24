import { type CollectionRow, isUniqueViolation, uuidv7, withTransaction } from "@open-vod/core";
import type { QueryExecutor } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { ApiError, notFound, readBody, readIdParam } from "../http.js";
import { requireCan, requireLibrary } from "../principal.js";
import { collectionResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const NameSchema = z.string().trim().min(1).max(200);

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

async function withNameConflict<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, "name_taken", "A collection with this name already exists here");
    }
    throw error;
  }
}

export function createCollectionRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "read", "collection"));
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
    const principal = requireCan(c, "create", "collection");
    const body = await readBody(c, z.object({ name: NameSchema, parentId: z.uuid().nullish() }));
    const library = await requireLibrary(pool, principal);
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
    const principal = requireCan(c, "update", "collection");
    const id = readIdParam(c, "collection");
    const body = await readBody(
      c,
      z.object({ name: NameSchema.optional(), parentId: z.uuid().nullable().optional() }),
    );
    const library = await requireLibrary(pool, principal);
    const updated = await withNameConflict(() =>
      withTransaction(pool, async (tx) => {
        // One move at a time per library: two moves could otherwise form a loop together.
        await tx.query("SELECT 1 FROM libraries WHERE id = $1 FOR UPDATE", [library.id]);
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
    const library = await requireLibrary(pool, requireCan(c, "delete", "collection"));
    const id = readIdParam(c, "collection");
    await withTransaction(pool, async (tx) => {
      const locked = await tx.query(
        "SELECT 1 FROM collections WHERE id = $1 AND library_id = $2 FOR UPDATE",
        [id, library.id],
      );
      if (locked.rows.length === 0) throw notFound("collection");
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
    });
    return c.body(null, 204);
  });

  return routes;
}
