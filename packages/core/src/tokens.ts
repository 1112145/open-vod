import { randomBytes } from "node:crypto";
import { sha256Hex } from "./crypto.js";

export interface GeneratedToken {
  /** Shown to its owner once; never stored. */
  token: string;
  hash: string;
}

/** Creates a random 256-bit token. Only its SHA-256 hash may be stored. */
export function generateToken(prefix = ""): GeneratedToken {
  const token = `${prefix}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

/** A plain hash is enough here: the tokens are random, so there is nothing to guess from it. */
export function hashToken(token: string): string {
  return sha256Hex(token);
}
