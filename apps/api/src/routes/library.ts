import {
  addEmbedSecret,
  createLibrary,
  createWebhookSecret,
  deleteLibrary,
  detectImageType,
  findLibraryBySlug,
  findLogo,
  type LibraryRow,
  type Logo,
  listDeliveries,
  normalizeOrigin,
  OutboundError,
  parseOutboundUrl,
  type RenditionName,
  RenditionNameSchema,
  retireEmbedSecret,
  saveLogo,
  slugify,
  unwrapEmbedSecrets,
  unwrapWebhookSecret,
  withTransaction,
} from "@open-vod/core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { auditRequest, changedFields } from "../audit.js";
import { ApiError, notFound, readBody, readIdParam, readQuery } from "../http.js";
import { requireInstanceOwner, requireLibrary, visibleLibraries } from "../principal.js";
import { libraryResource, logoUrl, webhookDeliveryResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const NameSchema = z.string().trim().min(1).max(200);
const MAX_LOGO_BYTES = 256 * 1024;

/** What the database keeps for a choice of renditions: null for all, so later ones are included. */
function storedRenditions(chosen: readonly RenditionName[]): RenditionName[] | null {
  const ordered = RenditionNameSchema.options.filter((name) => chosen.includes(name));
  return ordered.length === RenditionNameSchema.options.length ? null : ordered;
}

/** The library a request works in: its settings and its embed secret. */
export function createLibraryRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, masterKey } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(c, pool, "read", "library");
    return c.json({ library: libraryResource(library, env) });
  });

  routes.patch("/", async (c) => {
    const library = await requireLibrary(c, pool, "update", "library");
    const body = await readBody(
      c,
      z.object({
        name: NameSchema.optional(),
        allowedOrigins: z.array(z.string().max(300)).max(100).optional(),
        watermarkEnabled: z.boolean().optional(),
        strictMode: z.boolean().optional(),
        renditions: z.array(RenditionNameSchema).min(1).optional(),
        maxConcurrentSessions: z.number().int().min(1).max(1000).nullable().optional(),
        accentColor: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i, 'must be a colour such as "#d92d20"')
          .toLowerCase()
          .nullable()
          .optional(),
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
           max_concurrent_sessions = CASE WHEN $7 THEN $8 ELSE max_concurrent_sessions END,
           strict_mode = COALESCE($9, strict_mode),
           player_theme = CASE WHEN $10
             THEN player_theme || jsonb_build_object('accentColor', $11::text)
             ELSE player_theme END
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
          body.strictMode ?? null,
          body.accentColor !== undefined,
          body.accentColor ?? null,
        ],
      );
      const after = res.rows[0]!;
      const { updatedAt: _before, ...old } = libraryResource(before.rows[0], env);
      const { updatedAt: _after, ...current } = libraryResource(after, env);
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
    return c.json({ library: libraryResource(updated, env) });
  });

  const changeLogo = async (c: Context<ApiHonoEnv>, logo: Logo | null) => {
    const library = await requireLibrary(c, pool, "update", "library");
    const updated = await withTransaction(pool, async (tx) => {
      const after = await saveLogo(tx, library.id, logo);
      const [from, to] = [logoUrl(env, library), logoUrl(env, after)];
      if (from !== to) {
        await auditRequest(services, c, tx, {
          action: "library_changed",
          library: after,
          details: { logoUrl: { from, to } },
        });
      }
      return after;
    });
    return c.json({ library: libraryResource(updated, env) });
  };

  routes.put("/logo", async (c) => {
    const data = Buffer.from(await c.req.arrayBuffer());
    if (data.length > MAX_LOGO_BYTES) {
      throw new ApiError(413, "file_too_large", "The logo is larger than 256 KiB");
    }
    const contentType = detectImageType(data);
    if (!contentType) {
      throw new ApiError(400, "invalid_image", "The logo must be a PNG, JPEG or WebP image");
    }
    return changeLogo(c, { contentType, data });
  });

  routes.delete("/logo", (c) => changeLogo(c, null));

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

  // The address can hold a password of the receiver, so only owners see it.
  routes.get("/webhook", async (c) => {
    const library = await requireLibrary(c, pool, "read", "webhook");
    return c.json({ webhook: { url: library.webhook_url } });
  });

  routes.put("/webhook", async (c) => {
    const library = await requireLibrary(c, pool, "update", "webhook");
    const body = await readBody(c, z.object({ url: z.string().trim().max(2000).nullable() }));
    let url: string | null = null;
    try {
      if (body.url) url = parseOutboundUrl(body.url).href;
    } catch (error) {
      if (error instanceof OutboundError) throw new ApiError(400, error.code, error.message);
      throw error;
    }
    await withTransaction(pool, async (tx) => {
      await tx.query(
        `UPDATE libraries SET webhook_url = $2,
           webhook_secret_wrapped = COALESCE(webhook_secret_wrapped, $3)
         WHERE id = $1`,
        [library.id, url, createWebhookSecret(library.id, masterKey)],
      );
      if (url === library.webhook_url) return;
      // Without the path and query, which may hold a secret.
      const site = (address: string | null): string | null => address && new URL(address).origin;
      await auditRequest(services, c, tx, {
        action: "webhook_changed",
        library,
        details: { url: { from: site(library.webhook_url), to: site(url) } },
      });
    });
    return c.json({ webhook: { url } });
  });

  routes.get("/webhook/secret", async (c) => {
    const library = await requireLibrary(c, pool, "read", "webhook");
    const secret = unwrapWebhookSecret(library, masterKey);
    if (!secret) throw new ApiError(404, "webhook_not_found", "This library has no webhook yet");
    await auditRequest(services, c, pool, { action: "webhook_secret_shown", library });
    return c.json({ secret }, 200, { "Cache-Control": "no-store" });
  });

  routes.post("/webhook/secret", async (c) => {
    const library = await requireLibrary(c, pool, "update", "webhook");
    const wrapped = createWebhookSecret(library.id, masterKey);
    await withTransaction(pool, async (tx) => {
      await tx.query("UPDATE libraries SET webhook_secret_wrapped = $2 WHERE id = $1", [
        library.id,
        wrapped,
      ]);
      await auditRequest(services, c, tx, { action: "webhook_secret_replaced", library });
    });
    const secret = unwrapWebhookSecret(
      { id: library.id, webhook_secret_wrapped: wrapped },
      masterKey,
    );
    return c.json({ secret }, 200, { "Cache-Control": "no-store" });
  });

  routes.get("/webhook/deliveries", async (c) => {
    const library = await requireLibrary(c, pool, "read", "webhook");
    const { limit } = readQuery(
      c,
      z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
    );
    const deliveries = await listDeliveries(pool, library.id, limit);
    return c.json({ deliveries: deliveries.map(webhookDeliveryResource) });
  });

  return routes;
}

/** Every library of the instance: list, add and delete. */
export function createLibrariesRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, masterKey } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const visible = await visibleLibraries(c, pool);
    return c.json({ libraries: visible.map((library) => libraryResource(library, env)) });
  });

  routes.post("/", async (c) => {
    requireInstanceOwner(c);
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
    return c.json({ library: libraryResource(library, env) }, 201);
  });

  routes.delete("/:slug", async (c) => {
    requireInstanceOwner(c);
    const library = await findLibraryBySlug(pool, c.req.param("slug"));
    if (!library || !(await deleteLibrary(pool, library.id))) throw notFound("library");
    await auditRequest(services, c, pool, { action: "library_deleted", library });
    return c.body(null, 204);
  });

  return routes;
}

/** The logos of libraries, which players load without a session. */
export function createLogoRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();
  routes.get("/:id/:version", async (c) => {
    const id = readIdParam(c, "logo");
    const logo = await findLogo(pool, id, c.req.param("version"));
    if (!logo) throw notFound("logo");
    return c.body(new Uint8Array(logo.data), 200, {
      "Content-Type": logo.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
  });
  return routes;
}
