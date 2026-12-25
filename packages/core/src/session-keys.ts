import { createCipheriv, randomBytes } from "node:crypto";
import { unwrapKey, wrapKey } from "./crypto.js";

/*
 * Strict mode: the key server encrypts every content key with a secret that only the player of
 * this session has got. Someone who has the address of the playlist alone gets useless keys.
 * docs/native-apps.md describes the format for apps that unwrap keys themselves.
 */

const IV_LENGTH = 12;

const aad = (sessionId: string): string => `playback_session:${sessionId}:key`;

/** A secret for a new session: for the player, and encrypted for the database. */
export function createSessionKey(
  sessionId: string,
  masterKey: Buffer,
): { secret: string; wrapped: string } {
  const secret = randomBytes(32);
  return {
    secret: secret.toString("base64"),
    wrapped: wrapKey(secret, aad(sessionId), masterKey),
  };
}

/** AES-256-GCM. The answer is the IV, the encrypted key and the tag: 12, 16 and 16 bytes. */
export function wrapForSession(
  contentKey: Buffer,
  params: { sessionId: string; sessionKeyWrapped: string; masterKey: Buffer },
): Buffer {
  const secret = unwrapKey(params.sessionKeyWrapped, aad(params.sessionId), params.masterKey);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", secret, iv);
  return Buffer.concat([iv, cipher.update(contentKey), cipher.final(), cipher.getAuthTag()]);
}
