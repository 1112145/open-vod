import { findAuditEntries } from "@open-vod/core";
import { Hono } from "hono";
import * as contract from "../contract/schemas.js";
import { ApiError, readQuery } from "../http.js";
import { requireInstanceOwner } from "../principal.js";
import { auditEntryResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createAuditLogRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    requireInstanceOwner(c);
    const { cursor, limit, ...filter } = readQuery(c, contract.AuditFilter);
    const rows = await findAuditEntries(pool, { ...filter, after: cursor, limit: limit + 1 });
    const page = rows.slice(0, limit);
    return c.json({
      entries: page.map(auditEntryResource),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    });
  });

  // Said plainly, so that nobody has to wonder whether they got the address wrong.
  routes.on(["POST", "PUT", "PATCH", "DELETE"], ["/", "/:id"], (c) => {
    requireInstanceOwner(c);
    throw new ApiError(405, "audit_log_read_only", "The audit log can only be read");
  });

  return routes;
}
