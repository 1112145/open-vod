import type { QueryExecutor } from "../db/client.js";
import type { InvitationRow, UserRow } from "../db/types.js";
import { type LibraryRoles, setLibraryRoles } from "../library-roles.js";
import type { InvitationKind, Role } from "../schemas.js";
import { generateToken, hashToken } from "../tokens.js";
import { AuthError } from "./errors.js";
import { hashPassword } from "./passwords.js";
import { revokeUserSessions } from "./sessions.js";
import { createUser, findUserByEmail, findUserById, normalizeEmail } from "./users.js";

const LINK_TTL_SECONDS: Record<InvitationKind, number> = {
  invite: 48 * 3600,
  password_reset: 24 * 3600,
  one_time_sign_in: 15 * 60,
};

/** Shorter than a link that an operator hands over: it arrives at once. */
const EMAILED_RESET_TTL_SECONDS = 30 * 60;

const LINK_PATHS: Record<InvitationKind, string> = {
  invite: "/accept-invitation",
  password_reset: "/reset-password",
  one_time_sign_in: "/one-time-sign-in",
};

/**
 * Builds the link someone opens in the dashboard. The token sits in the fragment, which browsers
 * never send to a server, so it cannot end up in access logs or Referer headers.
 */
export function buildLinkUrl(dashboardUrl: string, kind: InvitationKind, token: string): string {
  return `${dashboardUrl}${LINK_PATHS[kind]}#${token}`;
}

async function createLink(
  db: QueryExecutor,
  params: {
    kind: InvitationKind;
    email: string;
    role: Role;
    libraryRoles?: LibraryRoles | undefined;
    userId?: string | undefined;
    invitedBy?: string | undefined;
    ttlSeconds?: number | undefined;
  },
): Promise<{ token: string; invitation: InvitationRow }> {
  const email = normalizeEmail(params.email);
  // Only the newest link of a kind works.
  await db.query(
    `UPDATE invitations SET used_at = now()
     WHERE lower(email) = $1 AND kind = $2 AND used_at IS NULL`,
    [email, params.kind],
  );
  const { token, hash } = generateToken();
  const res = await db.query<InvitationRow>(
    `INSERT INTO invitations (kind, email, role, user_id, invited_by, token_hash, expires_at, library_roles)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7), $8::jsonb)
     RETURNING *`,
    [
      params.kind,
      email,
      params.role,
      params.userId ?? null,
      params.invitedBy ?? null,
      hash,
      params.ttlSeconds ?? LINK_TTL_SECONDS[params.kind],
      JSON.stringify(params.libraryRoles ?? {}),
    ],
  );
  return { token, invitation: res.rows[0]! };
}

export async function inviteUser(
  db: QueryExecutor,
  params: {
    email: string;
    role: Role;
    libraryRoles?: LibraryRoles | undefined;
    invitedBy?: string | undefined;
  },
): Promise<{ token: string; invitation: InvitationRow }> {
  if (await findUserByEmail(db, params.email)) {
    throw new AuthError("email_taken", "Someone with this email already has an account");
  }
  return createLink(db, { kind: "invite", ...params });
}

/** Creates a link that lets a user choose a new password, and signs them out everywhere. */
export async function createPasswordResetLink(
  db: QueryExecutor,
  user: UserRow,
): Promise<{ token: string; invitation: InvitationRow }> {
  await revokeUserSessions(db, user.id);
  return createLink(db, {
    kind: "password_reset",
    email: user.email,
    role: user.role,
    userId: user.id,
  });
}

/**
 * Creates a reset link for whoever reads the mail of this address. Everybody can ask for one, so
 * it signs nobody out until it is used. Returns null when no password belongs to the address:
 * people who sign in through a provider must not get around it.
 */
export async function createEmailedResetLink(
  db: QueryExecutor,
  email: string,
): Promise<{ token: string; user: UserRow } | null> {
  const user = await findUserByEmail(db, email);
  if (!user?.password_hash || user.disabled_at) return null;
  const { token } = await createLink(db, {
    kind: "password_reset",
    email: user.email,
    role: user.role,
    userId: user.id,
    ttlSeconds: EMAILED_RESET_TTL_SECONDS,
  });
  return { token, user };
}

/** Creates a link that signs a user in once, for when their identity provider is down. */
export async function createOneTimeSignInLink(
  db: QueryExecutor,
  user: UserRow,
): Promise<{ token: string; invitation: InvitationRow }> {
  return createLink(db, {
    kind: "one_time_sign_in",
    email: user.email,
    role: user.role,
    userId: user.id,
  });
}

/** Looks up a link that can still be used, without using it. */
export async function findUsableLink(
  db: QueryExecutor,
  token: string,
): Promise<InvitationRow | null> {
  const res = await db.query<InvitationRow>(
    "SELECT * FROM invitations WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()",
    [hashToken(token)],
  );
  return res.rows[0] ?? null;
}

async function consumeLink(
  tx: QueryExecutor,
  token: string,
  kind: InvitationKind,
): Promise<InvitationRow> {
  // One statement, so a link that is opened twice at the same moment still works only once.
  const res = await tx.query<InvitationRow>(
    `UPDATE invitations SET used_at = now()
     WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING *`,
    [hashToken(token), kind],
  );
  const link = res.rows[0];
  if (!link) {
    throw new AuthError("invalid_link", "This link has expired or was already used");
  }
  return link;
}

/** Turns an invitation into an account with a password. Must run inside a transaction. */
export async function acceptInvitation(
  tx: QueryExecutor,
  params: { token: string; password: string; name?: string | undefined },
): Promise<UserRow> {
  const passwordHash = await hashPassword(params.password);
  const invitation = await consumeLink(tx, params.token, "invite");
  const user = await createUser(tx, {
    email: invitation.email,
    role: invitation.role,
    name: params.name,
    passwordHash,
  });
  await setLibraryRoles(tx, user.id, invitation.library_roles);
  return user;
}

/** Sets a new password through a reset link. Must run inside a transaction. */
export async function resetPassword(
  tx: QueryExecutor,
  params: { token: string; password: string },
): Promise<UserRow> {
  const passwordHash = await hashPassword(params.password);
  const link = await consumeLink(tx, params.token, "password_reset");
  const res = await tx.query<UserRow>(
    "UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING *",
    [link.user_id, passwordHash],
  );
  const user = res.rows[0];
  if (!user) {
    throw new AuthError("invalid_link", "This account no longer exists");
  }
  await revokeUserSessions(tx, user.id);
  return user;
}

/** Uses a one-time sign-in link. Must run inside a transaction. */
export async function useOneTimeSignInLink(tx: QueryExecutor, token: string): Promise<UserRow> {
  const link = await consumeLink(tx, token, "one_time_sign_in");
  const user = link.user_id ? await findUserById(tx, link.user_id) : null;
  if (!user || user.disabled_at) {
    throw new AuthError("invalid_link", "This account no longer exists");
  }
  return user;
}

/** Marks the open invitation of an email as used and returns it, or null when there is none. */
export async function claimInvitationByEmail(
  tx: QueryExecutor,
  email: string,
): Promise<InvitationRow | null> {
  const res = await tx.query<InvitationRow>(
    `UPDATE invitations SET used_at = now()
     WHERE id = (
       SELECT id FROM invitations
       WHERE lower(email) = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE
     )
     RETURNING *`,
    [normalizeEmail(email)],
  );
  return res.rows[0] ?? null;
}

export async function hasOpenInvitation(db: QueryExecutor, email: string): Promise<boolean> {
  const res = await db.query<{ found: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM invitations
       WHERE lower(email) = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now()
     ) AS found`,
    [normalizeEmail(email)],
  );
  return res.rows[0]?.found ?? false;
}
