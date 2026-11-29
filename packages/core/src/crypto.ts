import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const HEX_32_BYTES_RE = /^[0-9a-fA-F]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export const MASTER_KEY_CHECK_SETTING_KEY = "master_key_check";
export const MASTER_KEY_CHECK_AAD = "instance:master_key_check";
export const MASTER_KEY_CHECK_PLAINTEXT = "open-vod:master-key-check:v1";

export interface MasterKeyCheckValue {
  version: 1;
  wrapped: string;
}

/** Thrown when KEY_ENCRYPTION_KEY fails to unwrap stored key material or check values. */
export class MasterKeyMismatchError extends Error {
  constructor(
    message = "Content keys cannot be unwrapped: KEY_ENCRYPTION_KEY does not match the database",
  ) {
    super(message);
    this.name = "MasterKeyMismatchError";
  }
}

/** Parses a 32-byte master encryption key encoded as 64 hex chars or base64. */
export function parseMasterKey(raw: string): Buffer {
  if (HEX_32_BYTES_RE.test(raw)) {
    return Buffer.from(raw, "hex");
  }

  if (BASE64_RE.test(raw) && raw.length % 4 === 0) {
    const decoded = Buffer.from(raw, "base64");
    if (decoded.length === 32 && decoded.toString("base64") === raw) {
      return decoded;
    }
  }

  throw new Error(
    "KEY_ENCRYPTION_KEY must be a 32-byte key (64 hex characters or 44-character base64)",
  );
}

/** Encrypts secret bytes with AES-256-GCM bound to AAD (e.g. row ID). */
export function wrapKey(plaintext: Buffer, aad: string, masterKey: Buffer): string {
  if (masterKey.length !== 32) {
    throw new Error("Master key must be 32 bytes");
  }
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64");
}

/** Decrypts secret bytes wrapped by wrapKey and verifies AAD + GCM tag. */
export function unwrapKey(wrapped: string, aad: string, masterKey: Buffer): Buffer {
  if (masterKey.length !== 32) {
    throw new Error("Master key must be 32 bytes");
  }
  const raw = Buffer.from(wrapped, "base64");
  if (raw.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("Wrapped key payload is too short");
  }
  const iv = raw.subarray(0, IV_LENGTH);
  const tag = raw.subarray(raw.length - AUTH_TAG_LENGTH);
  const ciphertext = raw.subarray(IV_LENGTH, raw.length - AUTH_TAG_LENGTH);

  const decipher = createDecipheriv("aes-256-gcm", masterKey, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** Creates the stored check value used at API/worker startup to verify KEY_ENCRYPTION_KEY. */
export function createMasterKeyCheckValue(masterKey: Buffer): MasterKeyCheckValue {
  return {
    version: 1,
    wrapped: wrapKey(
      Buffer.from(MASTER_KEY_CHECK_PLAINTEXT, "utf8"),
      MASTER_KEY_CHECK_AAD,
      masterKey,
    ),
  };
}

/** Verifies the stored master key check value against the configured KEY_ENCRYPTION_KEY. */
export function verifyMasterKeyCheckValue(value: unknown, masterKey: Buffer): void {
  if (
    typeof value !== "object" ||
    value === null ||
    !("wrapped" in value) ||
    typeof (value as { wrapped: unknown }).wrapped !== "string"
  ) {
    throw new MasterKeyMismatchError();
  }

  try {
    const decrypted = unwrapKey(
      (value as { wrapped: string }).wrapped,
      MASTER_KEY_CHECK_AAD,
      masterKey,
    );
    if (decrypted.toString("utf8") !== MASTER_KEY_CHECK_PLAINTEXT) {
      throw new MasterKeyMismatchError();
    }
  } catch (error) {
    if (error instanceof MasterKeyMismatchError) {
      throw error;
    }
    throw new MasterKeyMismatchError();
  }
}

/** Returns a lowercase SHA-256 hex digest for tokens, API keys, and migration checksums. */
export function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
