import { randomBytes } from "node:crypto";
import { sha256Hex, unwrapKey, wrapKey } from "../crypto.js";
import type { QueryExecutor } from "../db/client.js";
import type { UserRow } from "../db/types.js";
import { AuthError } from "./errors.js";
import { revokeUserSessions } from "./sessions.js";
import { ACCOUNT_THROTTLE, clearFailures, recordFailure, reserveAttempt } from "./throttle.js";
import { encodeBase32, generateTotpSecret, matchTotpCode, totpUri } from "./totp.js";
import { findUserById } from "./users.js";

const RECOVERY_CODE_COUNT = 10;
/** 80 random bits, so a plain hash gives nothing away. */
const RECOVERY_CODE_BYTES = 10;
const TICKET_TTL_MS = 10 * 60_000;
const TICKET_AAD = "two-factor-ticket";

const secretAad = (userId: string): string => `user-totp:${userId}`;

const invalidCode = (): AuthError =>
  new AuthError("invalid_code", "This code is not right or was already used");

/** Where a sign-in goes on after the right password. */
export type SecondStep = "none" | "code" | "setup";

export function secondStepFor(user: UserRow, isRequired: boolean): SecondStep {
  if (user.totp_enabled) return "code";
  return isRequired ? "setup" : "none";
}

const passwordMark = (user: UserRow): string => sha256Hex(user.password_hash ?? "");

/** Proves that its holder has just given the right password. It opens nothing by itself. */
export function createTwoFactorTicket(user: UserRow, masterKey: Buffer): string {
  const content = { userId: user.id, mark: passwordMark(user), expiresAt: Date.now() + TICKET_TTL_MS };
  return wrapKey(Buffer.from(JSON.stringify(content)), TICKET_AAD, masterKey);
}

export async function resolveTwoFactorTicket(
  db: QueryExecutor,
  ticket: string,
  masterKey: Buffer,
): Promise<UserRow> {
  let content: { userId: string; mark: string; expiresAt: number } | null = null;
  try {
    content = JSON.parse(unwrapKey(ticket, TICKET_AAD, masterKey).toString("utf8"));
  } catch {
    // Damaged or made up.
  }
  const user =
    content && content.expiresAt > Date.now() ? await findUserById(db, content.userId) : null;
  // A password that changed in the meantime makes the ticket worthless.
  if (!user || user.disabled_at || passwordMark(user) !== content!.mark) {
    throw new AuthError("sign_in_failed", "The sign-in took too long. Try again");
  }
  return user;
}

/** Prepares a new secret. Nothing changes until enableTwoFactor proves that the app works. */
export async function beginTwoFactorSetup(
  db: QueryExecutor,
  user: UserRow,
  masterKey: Buffer,
): Promise<{ secret: string; uri: string }> {
  const secret = generateTotpSecret();
  const res = await db.query(
    "UPDATE users SET totp_secret_wrapped = $2 WHERE id = $1 AND NOT totp_enabled",
    [user.id, wrapKey(secret, secretAad(user.id), masterKey)],
  );
  if (res.rowCount === 0) {
    throw new AuthError("two_factor_enabled", "Two-factor authentication is already on");
  }
  return {
    secret: encodeBase32(secret),
    uri: totpUri(secret, { issuer: "open-vod", account: user.email }),
  };
}

function createRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    encodeBase32(randomBytes(RECOVERY_CODE_BYTES)).toLowerCase().match(/.{4}/g)!.join("-"),
  );
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

const hashRecoveryCode = (code: string): string =>
  sha256Hex(code.toLowerCase().replace(/[^a-z2-7]/g, ""));

/** Turns two-factor authentication on, and returns the recovery codes to show once. */
export async function enableTwoFactor(
  db: QueryExecutor,
  user: UserRow,
  code: string,
  masterKey: Buffer,
): Promise<string[]> {
  if (!user.totp_secret_wrapped || user.totp_enabled) throw invalidCode();
  const secret = unwrapKey(user.totp_secret_wrapped, secretAad(user.id), masterKey);
  const step = matchTotpCode(secret, code.replace(/\s/g, ""));
  if (step === null) throw invalidCode();

  const { codes, hashes } = createRecoveryCodes();
  // The secret must still be the one that was checked: another setup may have replaced it.
  const res = await db.query(
    `UPDATE users SET totp_enabled = true, totp_last_step = $3, totp_recovery_code_hashes = $4::jsonb
     WHERE id = $1 AND totp_secret_wrapped = $2 AND NOT totp_enabled`,
    [user.id, user.totp_secret_wrapped, step, JSON.stringify(hashes)],
  );
  if (res.rowCount === 0) throw invalidCode();
  return codes;
}

/** Replaces the recovery codes. The old ones stop working. */
export async function renewRecoveryCodes(db: QueryExecutor, user: UserRow): Promise<string[]> {
  const { codes, hashes } = createRecoveryCodes();
  const res = await db.query(
    "UPDATE users SET totp_recovery_code_hashes = $2::jsonb WHERE id = $1 AND totp_enabled",
    [user.id, JSON.stringify(hashes)],
  );
  if (res.rowCount === 0) {
    throw new AuthError("two_factor_not_set_up", "Set up two-factor authentication first");
  }
  return codes;
}

/**
 * Checks the second step of a sign-in: a code from the app, or one of the recovery codes. Each
 * works once, and wrong ones are limited like wrong passwords.
 */
export async function verifySecondFactor(
  db: QueryExecutor,
  user: UserRow,
  code: string,
  masterKey: Buffer,
): Promise<"app" | "recovery_code"> {
  const key = `totp:${user.id}`;
  if (!(await reserveAttempt(db, key, ACCOUNT_THROTTLE))) {
    throw new AuthError("too_many_attempts", "Too many wrong codes. Wait 15 minutes and try again");
  }

  let used: "app" | "recovery_code" | null = null;
  if (user.totp_enabled && user.totp_secret_wrapped) {
    const secret = unwrapKey(user.totp_secret_wrapped, secretAad(user.id), masterKey);
    const step = matchTotpCode(secret, code.replace(/\s/g, ""));
    if (step !== null) {
      const res = await db.query(
        `UPDATE users SET totp_last_step = $2
         WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`,
        [user.id, step],
      );
      if (res.rowCount === 1) used = "app";
    } else {
      const res = await db.query(
        `UPDATE users SET totp_recovery_code_hashes = totp_recovery_code_hashes - $2::text
         WHERE id = $1 AND totp_recovery_code_hashes ? $2::text`,
        [user.id, hashRecoveryCode(code)],
      );
      if (res.rowCount === 1) used = "recovery_code";
    }
  }
  if (!used) {
    await recordFailure(db, key, ACCOUNT_THROTTLE);
    throw invalidCode();
  }
  await clearFailures(db, key);
  return used;
}

/** Turns two-factor authentication off and forgets the secret and the recovery codes. */
export async function removeTwoFactor(db: QueryExecutor, userId: string): Promise<void> {
  await db.query(
    `UPDATE users SET totp_enabled = false, totp_secret_wrapped = NULL, totp_last_step = NULL,
       totp_recovery_code_hashes = '[]'::jsonb
     WHERE id = $1`,
    [userId],
  );
}

/** For someone who lost their device. Whoever has it now may be signed in, so all sessions end. */
export async function resetTwoFactor(db: QueryExecutor, user: UserRow): Promise<void> {
  await removeTwoFactor(db, user.id);
  await clearFailures(db, `totp:${user.id}`);
  await revokeUserSessions(db, user.id);
}
