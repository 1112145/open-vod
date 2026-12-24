import {
  addEmbedSecret,
  createLibrary,
  deleteLibrary,
  findLibraryBySlug,
  type LibraryRow,
  listLibraries,
  normalizeOrigin,
  type RenditionName,
  RenditionNameSchema,
  retireEmbedSecret,
  slugify,
  unwrapEmbedSecrets,
  withTransaction,
} from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { auditRequest, changedFields } from "../audit.js";
import { ApiError, notFound, readBody } from "../http.js";
import { requireCan, requireLibrary } from "../principal.js";
import { libraryResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const NameSchema = z.string().trim().min(1).max(200);

/** What the database keeps for a choice of renditions: null for all, so later ones are included. */
function storedRenditions(chosen: readonly RenditionName[]): RenditionName[] | null {
  const ordered = RenditionNameSchema.options.filter((name) => chosen.includes(name));
  return ordered.length === RenditionNameSchema.options.length ? null : ordered;
}

/** The library a request works in: its settings and its embed secret. */
export function createLibraryRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { pool, masterKey } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(c, pool, "read", "library");
    return c.json({ library: libraryResource(library) });
  });

  routes.patch("/", async (c) => {
    const library = await requireLibrary(c, pool, "update", "library");
    const body = await readBody(
      c,
      z.object({
        name: NameSchema.optional(),
        allowedOrigins: z.array(z.string().max(300)).max(100).optional(),
        watermarkEnabled: z.boolean().optional(),
        renditions: z.array(RenditionNameSchema).min(1).optional(),
        maxConcurrentSessions: z.number().int().min(1).max(1000).nullable().optional(),
      }),
    );
    const allowedOrigins = body.allowedOrigins?.map((raw) => {
      const origin = normalizeOrigin(raw);
      if (!origin) {
        throw new ApiError(
          400,
          "invalid_origin",
          `"${raw}" is not an origin. Use a form like "https://learn.example.com"`,
        );
      }
      return origin;
    });
    const updated = await withTransaction(pool, async (tx) => {
      const before = await tx.query<LibraryRow>(
        "SELECT * FROM libraries WHERE id = $1 FOR UPDATE",
        [library.id],
      );
      if (!before.rows[0]) throw notFound("library");
      const res = await tx.query<LibraryRow>(
        `UPDATE libraries SET
           name = COALESCE($2, name),
           allowed_origins = COALESCE($3::text[], allowed_origins),
           watermark_enabled = COALESCE($4, watermark_enabled),
           encoding_ladder = CASE WHEN $5 THEN $6::jsonb ELSE encoding_ladder END,
           max_concurrent_sessions = CASE WHEN $7 THEN $8 ELSE max_concurrent_sessions END
         WHERE id = $1
         RETURNING *`,
        [
          library.id,
          body.name ?? null,
          allowedOrigins ? [...new Set(allowedOrigins)] : null,
          body.watermarkEnabled ?? null,
          body.renditions !== undefined,
          JSON.stringify(body.renditions ? storedRenditions(body.renditions) : null),
          body.maxConcurrentSessions !== undefined,
          body.maxConcurrentSessions ?? null,
        ],
      );
      const after = res.rows[0]!;
      const { updatedAt: _before, ...old } = libraryResource(before.rows[0]);
      const { updatedAt: _after, ...current } = libraryResource(after);
      const changes = changedFields(old, current);
      if (Object.keys(changes).length > 0) {
        await auditRequest(services, c, tx, {
          action: "library_changed",
          library: after,
          details: changes,
        });
      }
      return after;
    });
    return c.json({ library: libraryResource(updated) });
  });

  // Whoever has this secret can give anyone access to any video, so only owners may read it.
  routes.get("/embed-secret", async (c) => {
    const library = await requireLibrary(c, pool, "read", "embed_secret");
    const current = unwrapEmbedSecrets(library, masterKey).at(-1);
    if (!current) {
      throw new ApiError(404, "embed_secret_not_found", "This library has no embed secret");
    }
    await auditRequest(services, c, pool, {
      action: "embed_secret_shown",
      library,
      target: { name: current.kid },
    });
    return c.json({ embedSecret: current }, 200, { "Cache-Control": "no-store" });
  });

  routes.get("/embed-secrets", async (c) => {
    const library = await requireLibrary(c, pool, "read", "embed_secret");
    const embedSecrets = unwrapEmbedSecrets(library, masterKey);
    await auditRequest(services, c, pool, {
      action: "embed_secret_shown",
      library,
      target: { name: embedSecrets.map((secret) => secret.kid).join(", ") },
    });
    return c.json({ embedSecrets }, 200, { "Cache-Control": "no-store" });
  });

  routes.post("/embed-secrets", async (c) => {
    const library = await requireLibrary(c, pool, "create", "embed_secret");
    const { kid } = await readBody(
      c,
      z.object({
        kid: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use at most 64 letters, digits, _ and -")
          .optional(),
      }),
    );
    const embedSecret = await addEmbedSecret(pool, { libraryId: library.id, masterKey, kid });
    if (!embedSecret) throw notFound("library");
    await auditRequest(services, c, pool, {
      action: "embed_secret_added",
      library,
      target: { name: embedSecret.kid },
    });
    return c.json({ embedSecret }, 201, { "Cache-Control": "no-store" });
  });

  routes.delete("/embed-secrets/:kid", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "embed_secret");
    const kid = c.req.param("kid");
    if (!(await retireEmbedSecret(pool, library.id, kid))) throw notFound("embed secret");
    await auditRequest(services, c, pool, {
      action: "embed_secret_retired",
      library,
      target: { name: kid },
    });
    return c.body(null, 204);
  });

  return routes;
}

/** Every library of the instance: list, add and delete. */
export function createLibrariesRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { pool, masterKey } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const principal = requireCan(c, "read", "library");
    const libraries = await listLibraries(pool);
    const visible =
      principal.type === "api_key"
        ? libraries.filter((library) => library.id === principal.libraryId)
        : libraries;
    return c.json({ libraries: visible.map(libraryResource) });
  });

  routes.post("/", async (c) => {
    requireCan(c, "create", "library");
    const body = await readBody(
      c,
      z.object({ name: NameSchema, slug: z.string().trim().optional() }),
    );
    const library = await createLibrary(pool, {
      name: body.name,
      slug: body.slug ?? slugify(body.name),
      masterKey,
    });
    await auditRequest(services, c, pool, { action: "library_created", library });
    return c.json({ library: libraryResource(library) }, 201);
  });

  routes.delete("/:slug", async (c) => {
    requireCan(c, "delete", "library");
    const library = await findLibraryBySlug(pool, c.req.param("slug"));
    if (!library || !(await deleteLibrary(pool, library.id))) throw notFound("library");
    await auditRequest(services, c, pool, { action: "library_deleted", library });
    return c.body(null, 204);
  });

  return routes;
}
