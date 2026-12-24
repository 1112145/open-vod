import { AuditActionSchema, findAuditEntries } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { ApiError, readQuery } from "../http.js";
import { requireCan } from "../principal.js";
import { auditEntryResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const TimeSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export function createAuditLogRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    requireCan(c, "read", "audit_log");
    const { cursor, limit, ...filter } = readQuery(
      c,
      z.object({
        person: z.string().trim().min(1).max(320).optional(),
        action: AuditActionSchema.optional(),
        from: TimeSchema.optional(),
        to: TimeSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        cursor: z.uuid().optional(),
      }),
    );
    const rows = await findAuditEntries(pool, { ...filter, after: cursor, limit: limit + 1 });
    const page = rows.slice(0, limit);
    return c.json({
      entries: page.map(auditEntryResource),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    });
  });

  // Said plainly, so that nobody has to wonder whether they got the address wrong.
  routes.on(["POST", "PUT", "PATCH", "DELETE"], ["/", "/:id"], (c) => {
    requireCan(c, "read", "audit_log");
    throw new ApiError(405, "audit_log_read_only", "The audit log can only be read");
  });

  return routes;
}
