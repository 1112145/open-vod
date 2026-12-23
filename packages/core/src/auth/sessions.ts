import type { QueryExecutor } from "../db/client.js";
import type { UserRow, UserSessionRow } from "../db/types.js";
import { generateToken, hashToken } from "../tokens.js";

export interface SessionLimits {
  idleTimeoutSeconds: number;
  maxAgeSeconds: number;
}

export interface NewSession {
  userId: string;
  provider: string;
  identityId?: string | null | undefined;
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
  maxAgeSeconds: number;
}

/** Starts a dashboard session. Every way to sign in ends here, so all sessions are the same. */
export async function createUserSession(
  db: QueryExecutor,
  params: NewSession,
): Promise<{ token: string; session: UserSessionRow }> {
  const { token, hash } = generateToken();
  const res = await db.query<UserSessionRow>(
    `INSERT INTO user_sessions (user_id, identity_id, provider, token_hash, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
     RETURNING *`,
    [
      params.userId,
      params.identityId ?? null,
      params.provider,
      hash,
      params.ipAddress ?? null,
      params.userAgent?.slice(0, 500) ?? null,
      params.maxAgeSeconds,
    ],
  );
  await db.query("UPDATE users SET last_sign_in_at = now() WHERE id = $1", [params.userId]);
  return { token, session: res.rows[0]! };
}

/**
 * Finds the live session behind a cookie and marks it as used. Returns null when the session was
 * revoked, was idle for too long or is older than the maximum age.
 */
export async function resolveUserSession(
  db: QueryExecutor,
  token: string,
  limits: SessionLimits,
): Promise<{ session: UserSessionRow; user: UserRow } | null> {
  const res = await db.query<UserSessionRow>(
    `SELECT * FROM user_sessions
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > now()
       AND created_at > now() - make_interval(secs => $2)
       AND last_active_at > now() - make_interval(secs => $3)`,
    [hashToken(token), limits.maxAgeSeconds, limits.idleTimeoutSeconds],
  );
  const session = res.rows[0];
  if (!session) return null;

  const userRes = await db.query<UserRow>(
    "SELECT * FROM users WHERE id = $1 AND disabled_at IS NULL",
    [session.user_id],
  );
  const user = userRes.rows[0];
  if (!user) return null;

  // One write a minute is precise enough for an idle timeout measured in hours.
  await db.query(
    `UPDATE user_sessions SET last_active_at = now()
     WHERE id = $1 AND last_active_at < now() - interval '1 minute'`,
    [session.id],
  );
  return { session, user };
}

export async function revokeSession(db: QueryExecutor, sessionId: string): Promise<void> {
  await db.query(
    "UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
    [sessionId],
  );
}

/** Ends every session of a user, except the one that asked for it when given. */
export async function revokeUserSessions(
  db: QueryExecutor,
  userId: string,
  exceptSessionId?: string,
): Promise<void> {
  await db.query(
    `UPDATE user_sessions SET revoked_at = now()
     WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [userId, exceptSessionId ?? null],
  );
}
