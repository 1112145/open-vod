import { unwrapKey, wrapKey } from "../crypto.js";
import type { QueryExecutor } from "../db/client.js";
import type { UserSessionRow } from "../db/types.js";
import type { ExternalIdentity } from "./providers.js";

/** How long to wait before asking a provider again that did not answer. */
const RETRY_SECONDS = 60;

const aad = (kind: "id" | "refresh", sessionId: string): string => `session-${kind}:${sessionId}`;

/** Keeps the provider's tokens with the session they belong to, encrypted. */
export async function saveProviderTokens(
  db: QueryExecutor,
  sessionId: string,
  { idToken, refreshToken }: Pick<ExternalIdentity, "idToken" | "refreshToken">,
  masterKey: Buffer,
): Promise<void> {
  const wrap = (kind: "id" | "refresh", token: string | undefined): string | null =>
    token ? wrapKey(Buffer.from(token, "utf8"), aad(kind, sessionId), masterKey) : null;
  await db.query(
    `UPDATE user_sessions
     SET id_token_wrapped = $2, refresh_token_wrapped = $3, provider_checked_at = now()
     WHERE id = $1`,
    [sessionId, wrap("id", idToken), wrap("refresh", refreshToken)],
  );
}

export function readIdToken(session: UserSessionRow, masterKey: Buffer): string | null {
  return session.id_token_wrapped
    ? unwrapKey(session.id_token_wrapped, aad("id", session.id), masterKey).toString("utf8")
    : null;
}

/**
 * Asks the provider whether the person behind a session may still sign in, at most once per
 * interval. Returns false when the provider ended the access. A provider that does not answer
 * changes nothing, so its outage does not sign everyone out.
 */
export async function recheckProviderSession(
  db: QueryExecutor,
  session: UserSessionRow,
  refresh: (refreshToken: string) => Promise<string | null>,
  params: { intervalSeconds: number; masterKey: Buffer },
): Promise<boolean> {
  // Only one of several requests at the same moment asks: a refresh token may work only once.
  const claimed = await db.query<{ refresh_token_wrapped: string }>(
    `UPDATE user_sessions SET provider_checked_at = now()
     WHERE id = $1 AND refresh_token_wrapped IS NOT NULL
       AND provider_checked_at <= now() - make_interval(secs => $2)
     RETURNING refresh_token_wrapped`,
    [session.id, params.intervalSeconds],
  );
  const wrapped = claimed.rows[0]?.refresh_token_wrapped;
  if (!wrapped) return true;

  const token = unwrapKey(wrapped, aad("refresh", session.id), params.masterKey).toString("utf8");
  let next: string | null;
  try {
    next = await refresh(token);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "provider_recheck_failed",
        provider: session.provider,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    await db.query(
      `UPDATE user_sessions
       SET provider_checked_at = now() - make_interval(secs => GREATEST($2::int - $3::int, 0))
       WHERE id = $1`,
      [session.id, params.intervalSeconds, RETRY_SECONDS],
    );
    return true;
  }
  if (next === null) return false;
  await db.query("UPDATE user_sessions SET refresh_token_wrapped = $2 WHERE id = $1", [
    session.id,
    wrapKey(Buffer.from(next, "utf8"), aad("refresh", session.id), params.masterKey),
  ]);
  return true;
}
