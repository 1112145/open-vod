import { randomBytes } from "node:crypto";
import { z } from "zod";

export const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const UuidV7Schema = z.string().regex(UUID_V7_REGEX, "Must be a valid UUIDv7");

let lastTimestampMs = -1;
let lastSeq = 0;

function randomSeqWithHeadroom(): number {
  const bytes = randomBytes(2);
  // Keep top bit of 12-bit rand_a clear so up to 2048 same-ms increments fit without carrying.
  return (((bytes[0] ?? 0) & 0x07) << 8) | (bytes[1] ?? 0);
}

/**
 * Generates an RFC 9562 monotonic UUIDv7 string.
 * Within the same millisecond, the 12-bit sub-millisecond sequence increments
 * so generated IDs always sort chronologically.
 */
export function uuidv7(timestampMs?: number): string {
  let ms: number;
  let seq: number;

  if (timestampMs !== undefined) {
    if (!Number.isInteger(timestampMs) || timestampMs < 0 || timestampMs > 0xffff_ffff_ffff) {
      throw new RangeError("timestampMs must be an integer between 0 and 2^48 - 1");
    }
    ms = timestampMs;
    const seqBytes = randomBytes(2);
    seq = (((seqBytes[0] ?? 0) & 0x0f) << 8) | (seqBytes[1] ?? 0);
  } else {
    const now = Date.now();
    if (now > lastTimestampMs) {
      lastTimestampMs = now;
      lastSeq = randomSeqWithHeadroom();
    } else {
      lastSeq += 1;
      if (lastSeq > 0x0fff) {
        lastTimestampMs += 1;
        lastSeq = 0;
      }
    }
    ms = lastTimestampMs;
    seq = lastSeq;
  }

  const bytes = Buffer.allocUnsafe(16);
  const ts = BigInt(ms);

  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);

  // Version 7 (0111) + 12-bit monotonic/random rand_a.
  bytes[6] = 0x70 | ((seq >> 8) & 0x0f);
  bytes[7] = seq & 0xff;

  // Variant 10xx + 62-bit cryptographic random rand_b.
  const randB = randomBytes(8);
  bytes[8] = ((randB[0] ?? 0) & 0x3f) | 0x80;
  randB.copy(bytes, 9, 1, 8);

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Returns true if the string matches RFC 9562 UUIDv7 syntax. */
export function isUuidV7(value: string): boolean {
  return UUID_V7_REGEX.test(value);
}

/** Extracts the 48-bit Unix millisecond timestamp from a UUIDv7 string. */
export function parseUuidV7Timestamp(id: string): Date {
  if (!isUuidV7(id)) {
    throw new Error(`Invalid UUIDv7: "${id}"`);
  }
  const hex = id.replace(/-/g, "").slice(0, 12);
  const ms = Number.parseInt(hex, 16);
  return new Date(ms);
}
