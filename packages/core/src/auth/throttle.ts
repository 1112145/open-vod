import { hashToken } from "../tokens.js";
import type { QueryExecutor } from "../db/client.js";
import { normalizeEmail } from "./users.js";

export interface ThrottleRule {
  maxFailures: number;
  windowSeconds: number;
  lockSeconds: number;
}

/** 5 wrong passwords within 15 minutes lock sign-ins for that email for 15 minutes. */
export const ACCOUNT_THROTTLE: ThrottleRule = {
  maxFailures: 5,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
};

/** Higher, because many people can share one address. Slows down guessing across many accounts. */
export const IP_THROTTLE: ThrottleRule = {
  maxFailures: 50,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
};

/** Password reset mails, so nobody can fill a mailbox with them. */
export const RESET_MAIL_THROTTLE: ThrottleRule = {
  maxFailures: 3,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
};

export const RESET_MAIL_IP_THROTTLE: ThrottleRule = {
  maxFailures: 20,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
};

export function accountThrottleKey(email: string): string {
  return `email:${hashToken(normalizeEmail(email))}`;
}

export function ipThrottleKey(ip: string): string {
  return `ip:${ip}`;
}

/**
 * Counts an attempt before the password is checked, so parallel guesses cannot slip past the
 * limit. Returns false when the key is locked or out of attempts.
 */
export async function reserveAttempt(
  db: QueryExecutor,
  key: string,
  rule: ThrottleRule,
): Promise<boolean> {
  const res = await db.query<{ allowed: boolean }>(
    `INSERT INTO sign_in_throttles AS t (key, failures, window_started_at)
     VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE SET
       failures = CASE
         WHEN t.locked_until > now() THEN t.failures
         WHEN t.locked_until <= now() OR t.window_started_at <= now() - make_interval(secs => $2) THEN 1
         ELSE t.failures + 1
       END,
       window_started_at = CASE
         WHEN t.locked_until > now() THEN t.window_started_at
         WHEN t.locked_until <= now() OR t.window_started_at <= now() - make_interval(secs => $2) THEN now()
         ELSE t.window_started_at
       END,
       locked_until = CASE WHEN t.locked_until > now() THEN t.locked_until ELSE NULL END
     RETURNING (locked_until IS NULL AND failures <= $3) AS allowed`,
    [key, rule.windowSeconds, rule.maxFailures],
  );
  return res.rows[0]?.allowed ?? false;
}

/** Starts the lock once a reserved attempt turned out to be the last one allowed. */
export async function recordFailure(
  db: QueryExecutor,
  key: string,
  rule: ThrottleRule,
): Promise<void> {
  await db.query(
    `UPDATE sign_in_throttles
     SET locked_until = now() + make_interval(secs => $2)
     WHERE key = $1 AND failures >= $3 AND locked_until IS NULL`,
    [key, rule.lockSeconds, rule.maxFailures],
  );
}

/** Gives a reserved attempt back after a successful sign-in from a shared address. */
export async function releaseAttempt(db: QueryExecutor, key: string): Promise<void> {
  await db.query(
    "UPDATE sign_in_throttles SET failures = GREATEST(failures - 1, 0) WHERE key = $1",
    [key],
  );
}

export async function clearFailures(db: QueryExecutor, key: string): Promise<void> {
  await db.query("DELETE FROM sign_in_throttles WHERE key = $1", [key]);
}
