import type { QueryExecutor } from "../db/client.js";
import type { UserRow } from "../db/types.js";
import { AuthError } from "./errors.js";
import { verifyPassword } from "./passwords.js";
import {
  ACCOUNT_THROTTLE,
  accountThrottleKey,
  clearFailures,
  IP_THROTTLE,
  ipThrottleKey,
  recordFailure,
  releaseAttempt,
  reserveAttempt,
} from "./throttle.js";
import { findUserByEmail } from "./users.js";

/**
 * Checks an email and password. The answer is the same for an unknown email, a wrong password and
 * a user without a password, and failures are limited per email and per address.
 */
export async function signInWithPassword(
  db: QueryExecutor,
  params: { email: string; password: string; ipAddress: string | null },
): Promise<UserRow> {
  const accountKey = accountThrottleKey(params.email);
  const ipKey = params.ipAddress ? ipThrottleKey(params.ipAddress) : null;

  const allowed =
    (ipKey === null || (await reserveAttempt(db, ipKey, IP_THROTTLE))) &&
    (await reserveAttempt(db, accountKey, ACCOUNT_THROTTLE));
  if (!allowed) {
    throw new AuthError(
      "too_many_attempts",
      "Too many failed sign-ins. Wait 15 minutes and try again",
    );
  }

  const user = await findUserByEmail(db, params.email);
  const matches = await verifyPassword(user?.password_hash, params.password);
  if (!user || !matches || user.disabled_at) {
    await recordFailure(db, accountKey, ACCOUNT_THROTTLE);
    if (ipKey) await recordFailure(db, ipKey, IP_THROTTLE);
    throw new AuthError("invalid_credentials", "Email or password is incorrect");
  }

  await clearFailures(db, accountKey);
  if (ipKey) await releaseAttempt(db, ipKey);
  return user;
}
