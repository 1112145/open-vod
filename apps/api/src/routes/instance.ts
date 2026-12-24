import {
  AuthError,
  getInstanceSettings,
  LOCAL_PROVIDER,
  revokePasswordOnlySessions,
  updateInstanceSettings,
  withTransaction,
} from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { auditRequest, changedFields } from "../audit.js";
import { readBody } from "../http.js";
import { requireCan } from "../principal.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createInstanceRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { pool } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    requireCan(c, "read", "instance");
    return c.json({ instance: await getInstanceSettings(pool) });
  });

  routes.patch("/", async (c) => {
    const principal = requireCan(c, "update", "instance");
    const body = await readBody(c, z.object({ requireTwoFactor: z.boolean().optional() }));
    const instance = await withTransaction(pool, async (tx) => {
      const before = await getInstanceSettings(tx);
      if (body.requireTwoFactor && !before.requireTwoFactor) {
        // Whoever asks it of others goes first, and is not signed out by their own change.
        if (principal.type === "user") {
          const own = await tx.query<{ ready: boolean }>(
            `SELECT u.totp_enabled OR s.provider <> $2 AS ready
             FROM user_sessions s JOIN users u ON u.id = s.user_id
             WHERE s.id = $1`,
            [principal.sessionId, LOCAL_PROVIDER],
          );
          if (!own.rows[0]?.ready) {
            throw new AuthError(
              "two_factor_not_set_up",
              "Set up two-factor authentication for your own account first",
            );
          }
        }
        await revokePasswordOnlySessions(tx);
      }
      const after = await updateInstanceSettings(tx, body);
      const changes = changedFields({ ...before }, { ...after });
      if (Object.keys(changes).length > 0) {
        await auditRequest(services, c, tx, {
          action: "instance_settings_changed",
          details: changes,
        });
      }
      return after;
    });
    return c.json({ instance });
  });

  return routes;
}
