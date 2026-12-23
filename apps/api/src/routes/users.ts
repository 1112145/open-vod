import {
  buildLinkUrl,
  changeUserRole,
  findUserById,
  type InvitationRow,
  inviteUser,
  removeUser,
  RoleSchema,
  type UserRow,
  withTransaction,
} from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { notFound, readBody, readIdParam } from "../http.js";
import { requireCan } from "../principal.js";
import { invitationResource, userResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createUserRoutes({ env, pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    requireCan(c, "read", "user");
    const users = await pool.query<UserRow>("SELECT * FROM users ORDER BY lower(email)");
    const invitations = await pool.query<InvitationRow>(
      `SELECT * FROM invitations
       WHERE kind = 'invite' AND used_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`,
    );
    return c.json({
      users: users.rows.map(userResource),
      invitations: invitations.rows.map(invitationResource),
    });
  });

  // Adding someone creates an invitation. The account appears when they set a password through
  // the link, or sign in through a provider that vouches for this email.
  routes.post("/", async (c) => {
    const principal = requireCan(c, "create", "user");
    const body = await readBody(c, z.object({ email: z.email().max(320), role: RoleSchema }));
    const { token, invitation } = await withTransaction(pool, (tx) =>
      inviteUser(tx, {
        ...body,
        invitedBy: principal.type === "user" ? principal.userId : undefined,
      }),
    );
    return c.json(
      {
        invitation: invitationResource(invitation),
        /** Shown once: only its hash is stored. */
        link: buildLinkUrl(env.PUBLIC_DASHBOARD_URL, "invite", token),
      },
      201,
    );
  });

  routes.delete("/invitations/:id", async (c) => {
    requireCan(c, "delete", "user");
    const res = await pool.query(
      "DELETE FROM invitations WHERE id = $1 AND kind = 'invite' AND used_at IS NULL",
      [readIdParam(c, "invitation")],
    );
    if (res.rowCount === 0) throw notFound("invitation");
    return c.body(null, 204);
  });

  routes.patch("/:id", async (c) => {
    requireCan(c, "update", "user");
    const id = readIdParam(c, "user");
    const { role } = await readBody(c, z.object({ role: RoleSchema }));
    const updated = await withTransaction(pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user) throw notFound("user");
      return changeUserRole(tx, user, role);
    });
    return c.json({ user: userResource(updated) });
  });

  routes.delete("/:id", async (c) => {
    requireCan(c, "delete", "user");
    const id = readIdParam(c, "user");
    await withTransaction(pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user) throw notFound("user");
      await removeUser(tx, user);
    });
    return c.body(null, 204);
  });

  return routes;
}
