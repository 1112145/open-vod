const BYTE_UNITS: Record<string, number> = {
  "": 1,
  B: 1,
  KB: 1000,
  MB: 1000 ** 2,
  GB: 1000 ** 3,
  TB: 1000 ** 4,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4,
};

const DURATION_UNITS: Record<string, number> = {
  "": 1,
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
};

export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;

/** Parses "500GiB", "20 GB" or a plain number of bytes. */
export function parseByteSize(raw: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(raw);
  const factor = match ? BYTE_UNITS[match[2]!.toUpperCase()] : undefined;
  if (!match || factor === undefined) {
    throw new Error(`Invalid size "${raw}": use a number with a unit, for example "500GiB"`);
  }
  const bytes = Math.round(Number(match[1]) * factor);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new Error(`Invalid size "${raw}": must be greater than zero`);
  }
  return bytes;
}

/** Parses "15m", "24h", "14d" or a plain number of seconds. */
export function parseDurationSeconds(raw: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([smhd]?)\s*$/.exec(raw);
  const factor = match ? DURATION_UNITS[match[2]!] : undefined;
  if (!match || factor === undefined) {
    throw new Error(`Invalid duration "${raw}": use a number with s, m, h or d, for example "24h"`);
  }
  const seconds = Math.round(Number(match[1]) * factor);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error(`Invalid duration "${raw}": must be greater than zero`);
  }
  return seconds;
}
