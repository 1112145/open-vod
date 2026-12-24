import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// What every authenticator app supports (RFC 6238 with its defaults).
const STEP_SECONDS = 30;
const DIGITS = 6;
const SECRET_BYTES = 20;
/** Codes from one step before or after are accepted, for clocks that are a little off. */
const STEP_TOLERANCE = 1;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

export function generateTotpSecret(): Buffer {
  return randomBytes(SECRET_BYTES);
}

export function totpCode(secret: Buffer, step: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(number).padStart(digits, "0");
}

export const totpStep = (at: number = Date.now()): number => Math.floor(at / 1000 / STEP_SECONDS);

/** Returns the time step the code belongs to, or null when it is wrong or too old. */
export function matchTotpCode(secret: Buffer, code: string, at?: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(at);
  for (let step = now + STEP_TOLERANCE; step >= now - STEP_TOLERANCE; step -= 1) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** What authenticator apps read from the QR code. */
export function totpUri(secret: Buffer, params: { issuer: string; account: string }): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.account)}`;
  const query = `secret=${encodeBase32(secret)}&issuer=${encodeURIComponent(params.issuer)}`;
  return `otpauth://totp/${label}?${query}`;
}
