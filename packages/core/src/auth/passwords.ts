import { type Algorithm, hash, verify } from "@node-rs/argon2";
import { AuthError } from "./errors.js";

export const MIN_PASSWORD_LENGTH = 12;
/** Bounds the work one request can cause; far above any real password or passphrase. */
export const MAX_PASSWORD_LENGTH = 256;

// OWASP Password Storage Cheat Sheet: Argon2id with 19 MiB, 2 iterations and 1 lane.
// The enum is `const`, which isolatedModules cannot read, so its value is written out.
const ARGON2ID = 2 as Algorithm.Argon2id;
const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

let decoyHash: Promise<string> | undefined;

/** Refuses passwords that are too short to be safe or too long to be real. */
export function assertAcceptablePassword(password: string): void {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) {
    throw new AuthError(
      "password_too_short",
      `Use a password of at least ${MIN_PASSWORD_LENGTH} characters`,
    );
  }
  if (length > MAX_PASSWORD_LENGTH) {
    throw new AuthError(
      "password_too_long",
      `Use a password of at most ${MAX_PASSWORD_LENGTH} characters`,
    );
  }
}

export async function hashPassword(password: string): Promise<string> {
  assertAcceptablePassword(password);
  return hash(password, ARGON2_OPTIONS);
}

/**
 * Checks a password. Without a stored hash (unknown email, or a user who only signs in through a
 * provider) it still does the same work, so response times do not reveal which emails exist.
 */
export async function verifyPassword(
  storedHash: string | null | undefined,
  password: string,
): Promise<boolean> {
  if ([...password].length > MAX_PASSWORD_LENGTH) {
    return false;
  }
  if (!storedHash) {
    decoyHash ??= hash("open-vod decoy password", ARGON2_OPTIONS);
    await verify(await decoyHash, password);
    return false;
  }
  return verify(storedHash, password);
}
