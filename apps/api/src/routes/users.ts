import {
  buildLinkUrl,
  changeUserRole,
  findUserById,
  type InvitationRow,
  inviteUser,
  LibraryRoleSchema,
  type LibraryRoles,
  listLibraryRoles,
  type QueryExecutor,
  removeUser,
  resetTwoFactor,
  resolveLibraryRoles,
  type Role,
  RoleSchema,
  setLibraryRoles,
  type UserRow,
  withTransaction,
} from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { auditRequest } from "../audit.js";
import { ApiError, notFound, readBody, readIdParam } from "../http.js";
import { requireInstanceOwner } from "../principal.js";
import {
  describeAccess,
  invitationResource,
  libraryRolesResource,
  userResource,
} from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const LibraryRolesSchema = z.record(z.string(), LibraryRoleSchema);

async function readLibraryRoles(
  db: QueryExecutor,
  bySlug: z.infer<typeof LibraryRolesSchema>,
): Promise<LibraryRoles> {
  const { roles, unknown } = await resolveLibraryRoles(db, bySlug);
  if (unknown.length > 0) {
    throw new ApiError(404, "library_not_found", `There is no library "${unknown[0]}"`);
  }
  return roles;
}

function requireSomeAccess(role: Role, libraryCount: number): void {
  if (role === "member" && libraryCount === 0) {
    throw new ApiError(400, "no_library_role", "A member needs a role in at least one library");
  }
}

export function createUserRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    requireInstanceOwner(c);
    const users = await pool.query<UserRow>("SELECT * FROM users ORDER BY lower(email)");
    const invitations = await pool.query<InvitationRow>(
      `SELECT * FROM invitations
       WHERE kind = 'invite' AND used_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`,
    );
    const libraryRoles = await listLibraryRoles(pool);
    return c.json({
      users: users.rows.map((user) =>
        userResource(
          user,
          libraryRoles.filter((row) => row.user_id === user.id),
        ),
      ),
      invitations: invitations.rows.map(invitationResource),
    });
  });

  // Adding someone creates an invitation. The account appears when they set a password through
  // the link, or sign in through a provider that vouches for this email.
  routes.post("/", async (c) => {
    const principal = requireInstanceOwner(c);
    const body = await readBody(
      c,
      z.object({
        email: z.email().max(320),
        role: RoleSchema,
        libraryRoles: LibraryRolesSchema.default({}),
      }),
    );
    const { token, invitation } = await withTransaction(pool, async (tx) => {
      const libraryRoles = await readLibraryRoles(tx, body.libraryRoles);
      requireSomeAccess(body.role, Object.keys(libraryRoles).length);
      const invited = await inviteUser(tx, {
        email: body.email,
        role: body.role,
        libraryRoles,
        invitedBy: principal.type === "user" ? principal.userId : undefined,
      });
      await auditRequest(services, c, tx, {
        action: "user_invited",
        target: { name: invited.invitation.email },
        details: { role: describeAccess(body.role, body.libraryRoles) },
      });
      return invited;
    });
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
    requireInstanceOwner(c);
    const id = readIdParam(c, "invitation");
    await withTransaction(pool, async (tx) => {
      const res = await tx.query<InvitationRow>(
        "DELETE FROM invitations WHERE id = $1 AND kind = 'invite' AND used_at IS NULL RETURNING *",
        [id],
      );
      if (!res.rows[0]) throw notFound("invitation");
      await auditRequest(services, c, tx, {
        action: "invitation_withdrawn",
        target: { name: res.rows[0].email },
      });
    });
    return c.body(null, 204);
  });

  routes.patch("/:id", async (c) => {
    requireInstanceOwner(c);
    const id = readIdParam(c, "user");
    const { role, libraryRoles } = await readBody(
      c,
      z.object({ role: RoleSchema, libraryRoles: LibraryRolesSchema.optional() }),
    );
    const updated = await withTransaction(pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user) throw notFound("user");
      const before = await listLibraryRoles(tx, id);
      const changed = await changeUserRole(tx, user, role);
      if (libraryRoles) await setLibraryRoles(tx, id, await readLibraryRoles(tx, libraryRoles));
      const after = await listLibraryRoles(tx, id);
      requireSomeAccess(role, after.length);
      const from = describeAccess(user.role, libraryRolesResource(before));
      const to = describeAccess(role, libraryRolesResource(after));
      if (from !== to) {
        await auditRequest(services, c, tx, {
          action: "user_role_changed",
          target: { id, name: user.email },
          details: { role: { from, to } },
        });
      }
      return userResource(changed, after);
    });
    return c.json({ user: updated });
  });

  routes.delete("/:id/two-factor", async (c) => {
    requireInstanceOwner(c);
    const id = readIdParam(c, "user");
    await withTransaction(pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user) throw notFound("user");
      if (!user.totp_enabled) return;
      await resetTwoFactor(tx, user);
      await auditRequest(services, c, tx, {
        action: "two_factor_reset",
        target: { id, name: user.email },
      });
    });
    return c.body(null, 204);
  });

  routes.delete("/:id", async (c) => {
    requireInstanceOwner(c);
    const id = readIdParam(c, "user");
    await withTransaction(pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user) throw notFound("user");
      await removeUser(tx, user);
      await auditRequest(services, c, tx, {
        action: "user_removed",
        target: { id, name: user.email },
      });
    });
    return c.body(null, 204);
  });

  return routes;
}
