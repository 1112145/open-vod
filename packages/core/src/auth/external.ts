import type { QueryExecutor } from "../db/client.js";
import type { UserIdentityRow, UserRow } from "../db/types.js";
import {
  type LibraryRoleRow,
  listLibraryRoles,
  resolveLibraryRoles,
  setLibraryRoles,
} from "../library-roles.js";
import type { LibraryRole, Role } from "../schemas.js";
import { AuthError } from "./errors.js";
import { claimInvitationByEmail, hasOpenInvitation } from "./invitations.js";
import type { ExternalIdentity, ExternalProviderSettings, RoleMapping } from "./providers.js";
import { createUser, findUserByEmail, findUserById, normalizeEmail } from "./users.js";

export interface MappedRoles {
  role: Role;
  /** By the short name of the library. */
  libraryRoles: Record<string, LibraryRole>;
}

/** The strongest roles that the person's groups map to, or null when none of them does. */
export function resolveMappedRoles(
  mapping: RoleMapping,
  groups: readonly string[],
): MappedRoles | null {
  const grants = groups
    .filter((group) => Object.hasOwn(mapping, group))
    .map((group) => mapping[group]!);
  if (grants.length === 0) return null;

  const everywhere = grants.filter((grant) => typeof grant === "string");
  const libraryRoles: Record<string, LibraryRole> = {};
  for (const grant of grants) {
    if (typeof grant === "string" || libraryRoles[grant.library] === "owner") continue;
    libraryRoles[grant.library] = grant.role;
  }
  if (everywhere.includes("owner")) return { role: "owner", libraryRoles: {} };
  return { role: everywhere.length > 0 ? "editor" : "member", libraryRoles };
}

async function createLinkedUser(
  tx: QueryExecutor,
  provider: ExternalProviderSettings,
  identity: ExternalIdentity,
  role: Role,
  roleManagedBy: string | null,
): Promise<UserRow> {
  if (!identity.email) {
    throw new AuthError("sign_in_failed", `"${provider.name}" sent no email address`);
  }
  if (provider.requireVerifiedEmail && !identity.emailVerified) {
    throw new AuthError(
      "email_not_verified",
      `"${provider.name}" has not verified this email address`,
    );
  }
  return createUser(tx, {
    email: identity.email,
    name: identity.name,
    role,
    roleManagedBy,
    emailVerified: identity.emailVerified,
  });
}

async function hasIdentity(db: QueryExecutor, userId: string): Promise<boolean> {
  const res = await db.query("SELECT 1 FROM user_identities WHERE user_id = $1 LIMIT 1", [userId]);
  return res.rows.length > 0;
}

/** Decides which account a first-time identity belongs to, creating one when the rules allow it. */
async function admitNewIdentity(
  tx: QueryExecutor,
  provider: ExternalProviderSettings,
  identity: ExternalIdentity,
  mapped: MappedRoles | null,
): Promise<{ user: UserRow; isNew: boolean }> {
  const existing = identity.email ? await findUserByEmail(tx, identity.email) : null;
  if (existing) {
    // Linking hands over an existing account, so the provider must vouch for the address.
    if (!identity.emailVerified) {
      throw new AuthError(
        "email_not_verified",
        `"${provider.name}" has not verified this email address`,
      );
    }
    // The account must have come by its address honestly too. Whoever registered at another
    // provider with an address that is not theirs would otherwise share the account from now on.
    if (!existing.email_verified && (await hasIdentity(tx, existing.id))) {
      throw new AuthError(
        "email_taken",
        "An account from another provider uses this email address without having verified it",
      );
    }
    return { user: existing, isNew: false };
  }

  if (mapped) {
    const user = await createLinkedUser(tx, provider, identity, mapped.role, provider.name);
    if (identity.emailVerified) {
      await claimInvitationByEmail(tx, user.email);
    }
    return { user, isNew: true };
  }

  if (identity.email && (await hasOpenInvitation(tx, identity.email))) {
    if (!identity.emailVerified) {
      throw new AuthError(
        "email_not_verified",
        `"${provider.name}" has not verified this email address`,
      );
    }
    const invitation = await claimInvitationByEmail(tx, identity.email);
    if (invitation) {
      const user = await createLinkedUser(tx, provider, identity, invitation.role, null);
      await setLibraryRoles(tx, user.id, invitation.library_roles);
      return { user, isNew: true };
    }
  }

  if (provider.allowPublicRegistration) {
    const user = await createLinkedUser(tx, provider, identity, provider.defaultRole, null);
    return { user, isNew: true };
  }
  throw new AuthError("not_invited", "Ask an owner to invite you, then sign in again");
}

export interface ResolvedUser {
  user: UserRow;
  identityId: string;
  /** Whether this sign-in made the account. */
  isNew: boolean;
  /** The role before the provider's groups were applied. */
  previousRole: Role;
  previousLibraryRoles: LibraryRoleRow[];
}

/**
 * Finds or creates the account behind a proven external identity, whichever driver proved it.
 * Accounts are linked to the provider's subject, so a changed email leads to the same account.
 * Must run inside a transaction.
 */
export async function resolveExternalUser(
  tx: QueryExecutor,
  provider: ExternalProviderSettings,
  identity: ExternalIdentity,
): Promise<ResolvedUser> {
  // Two first sign-ins of one person at the same moment must not create two accounts.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `identity:${provider.name}:${identity.subject}`,
  ]);

  const mapped = provider.roleMapping
    ? resolveMappedRoles(provider.roleMapping, identity.groups)
    : null;
  // A library may not exist yet, or no longer. Its groups give nothing then.
  const mappedLibraries = (await resolveLibraryRoles(tx, mapped?.libraryRoles ?? {})).roles;
  const isMappedToNothing =
    mapped?.role === "member" && Object.keys(mappedLibraries).length === 0;
  if (provider.roleMapping && (!mapped || isMappedToNothing)) {
    throw new AuthError("no_role", "Your account has no access. Ask an administrator for a role");
  }

  const linked = await tx.query<UserIdentityRow>(
    "SELECT * FROM user_identities WHERE provider = $1 AND subject = $2",
    [provider.name, identity.subject],
  );
  const link = linked.rows[0];

  let user: UserRow;
  let identityId: string;
  let isNew = false;
  const profile = JSON.stringify(identity.profile);
  if (link) {
    user = (await findUserById(tx, link.user_id))!;
    identityId = link.id;
    await tx.query(
      `UPDATE user_identities SET email = $2, raw_profile = $3::jsonb, last_checked_at = now()
       WHERE id = $1`,
      [link.id, identity.email, profile],
    );
  } else {
    ({ user, isNew } = await admitNewIdentity(tx, provider, identity, mapped));
    const created = await tx.query<{ id: string }>(
      `INSERT INTO user_identities (user_id, provider, subject, email, raw_profile, last_checked_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, now())
       RETURNING id`,
      [user.id, provider.name, identity.subject, identity.email, profile],
    );
    identityId = created.rows[0]!.id;
  }

  const previousRole = user.role;
  const previousLibraryRoles = await listLibraryRoles(tx, user.id);
  if (user.disabled_at) {
    throw new AuthError("not_invited", "This account is disabled");
  }

  // The provider stays the source of truth for mapped roles, at every sign-in.
  if (mapped) {
    if (user.role !== mapped.role || user.role_managed_by !== provider.name) {
      const res = await tx.query<UserRow>(
        "UPDATE users SET role = $2, role_managed_by = $3 WHERE id = $1 RETURNING *",
        [user.id, mapped.role, provider.name],
      );
      user = res.rows[0]!;
    }
    await setLibraryRoles(tx, user.id, mappedLibraries);
  } else if (!provider.roleMapping && user.role_managed_by === provider.name) {
    // The operator removed the mapping, so owners manage this role again.
    const res = await tx.query<UserRow>(
      "UPDATE users SET role_managed_by = NULL WHERE id = $1 RETURNING *",
      [user.id],
    );
    user = res.rows[0]!;
  }

  if (provider.syncUserInfo) {
    const newEmail = identity.email && identity.emailVerified ? identity.email : null;
    const res = await tx.query<UserRow>(
      `UPDATE users SET
         name = COALESCE($2, name),
         email = CASE
           WHEN $3::text IS NULL THEN email
           WHEN EXISTS (SELECT 1 FROM users o WHERE lower(o.email) = $3 AND o.id <> users.id) THEN email
           ELSE $3
         END
       WHERE id = $1
       RETURNING *`,
      [user.id, identity.name, newEmail ? normalizeEmail(newEmail) : null],
    );
    user = res.rows[0]!;
  }

  if (
    !user.email_verified &&
    identity.emailVerified &&
    identity.email &&
    normalizeEmail(identity.email) === normalizeEmail(user.email)
  ) {
    const res = await tx.query<UserRow>(
      "UPDATE users SET email_verified = true WHERE id = $1 RETURNING *",
      [user.id],
    );
    user = res.rows[0]!;
  }

  return { user, identityId, isNew, previousRole, previousLibraryRoles };
}
