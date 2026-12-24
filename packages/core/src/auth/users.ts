import type { QueryExecutor } from "../db/client.js";
import { isUniqueViolation } from "../db/transaction.js";
import type { UserRow } from "../db/types.js";
import type { Role } from "../schemas.js";
import { AuthError } from "./errors.js";
import { hashPassword } from "./passwords.js";
import { revokeUserSessions } from "./sessions.js";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserByEmail(db: QueryExecutor, email: string): Promise<UserRow | null> {
  const res = await db.query<UserRow>("SELECT * FROM users WHERE lower(email) = $1", [
    normalizeEmail(email),
  ]);
  return res.rows[0] ?? null;
}

export async function findUserById(db: QueryExecutor, id: string): Promise<UserRow | null> {
  const res = await db.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
  return res.rows[0] ?? null;
}

export async function hasUsers(db: QueryExecutor): Promise<boolean> {
  const res = await db.query<{ found: boolean }>("SELECT EXISTS (SELECT 1 FROM users) AS found");
  return res.rows[0]?.found ?? false;
}

export async function createUser(
  db: QueryExecutor,
  params: {
    email: string;
    role: Role;
    name?: string | null | undefined;
    passwordHash?: string | null | undefined;
    roleManagedBy?: string | null | undefined;
    emailVerified?: boolean | undefined;
  },
): Promise<UserRow> {
  try {
    const res = await db.query<UserRow>(
      `INSERT INTO users (email, name, password_hash, role, role_managed_by, email_verified)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        normalizeEmail(params.email),
        params.name?.trim() || null,
        params.passwordHash ?? null,
        params.role,
        params.roleManagedBy ?? null,
        params.emailVerified ?? false,
      ],
    );
    return res.rows[0]!;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AuthError("email_taken", "Someone with this email already has an account");
    }
    throw error;
  }
}

/**
 * Locks every owner so two requests cannot each remove "the other" owner, and refuses a change
 * that would leave the instance without one. Must run inside a transaction.
 */
async function assertNotLastOwner(tx: QueryExecutor, userId: string): Promise<void> {
  const owners = await tx.query<{ id: string }>(
    "SELECT id FROM users WHERE role = 'owner' AND disabled_at IS NULL ORDER BY id FOR UPDATE",
  );
  if (owners.rows.length === 1 && owners.rows[0]!.id === userId) {
    throw new AuthError("last_owner", "This is the only owner. Make someone else an owner first");
  }
}

/** Changes a role by hand. Must run inside a transaction. */
export async function changeUserRole(
  tx: QueryExecutor,
  user: UserRow,
  role: Role,
): Promise<UserRow> {
  if (user.role_managed_by) {
    throw new AuthError(
      "role_managed_by_provider",
      `This role is managed by "${user.role_managed_by}". Change the person's groups there`,
    );
  }
  if (user.role === "owner" && role !== "owner") {
    await assertNotLastOwner(tx, user.id);
  }
  const res = await tx.query<UserRow>("UPDATE users SET role = $2 WHERE id = $1 RETURNING *", [
    user.id,
    role,
  ]);
  return res.rows[0]!;
}

/** Deletes an account; its sessions and provider links go with it. Must run in a transaction. */
export async function removeUser(tx: QueryExecutor, user: UserRow): Promise<void> {
  if (user.role === "owner") {
    await assertNotLastOwner(tx, user.id);
  }
  await tx.query("DELETE FROM users WHERE id = $1", [user.id]);
}

/** Sets a password and signs out every other session, in case the old password was stolen. */
export async function setUserPassword(
  db: QueryExecutor,
  userId: string,
  password: string,
  keepSessionId?: string,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  await db.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, passwordHash]);
  await revokeUserSessions(db, userId, keepSessionId);
}
