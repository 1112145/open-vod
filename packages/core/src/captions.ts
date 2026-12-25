import type { QueryExecutor } from "./db/client.js";

export interface CaptionTrack {
  /** BCP 47, such as "en" or "pt-BR". */
  language: string;
  label: string;
}

/** The usual spelling of a language tag, or null when it is none. */
export function normalizeLanguage(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    return null;
  }
}

/** What speakers of the language call it, such as "Tiếng Việt". */
export function languageName(language: string): string {
  const name = new Intl.DisplayNames([language, "en"], { type: "language" }).of(language) ?? language;
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
}

const CUE_TIME = /^[ \t]*(?:\d+:)?\d{2}:\d{2}[.,]\d{3}[ \t]+-->[ \t]+(?:\d+:)?\d{2}:\d{2}[.,]\d{3}/;

/**
 * Accepts WebVTT and SubRip, which editing tools export most, and returns WebVTT. Null means
 * that the text has no captions in either format.
 */
export function toWebVtt(text: string): string | null {
  // PostgreSQL cannot store the null character.
  const source = text.replace(/^\uFEFF/, "").replace(/\0/g, "").split(/\r\n|\r|\n/);
  if (!source.some((line) => CUE_TIME.test(line))) return null;
  // SubRip has the same blocks, with a comma in the times and without a first line.
  const lines = source.map((line) =>
    CUE_TIME.test(line) ? line.trim().replace(/(\d),(\d{3})/g, "$1.$2") : line,
  );
  const vtt = lines.join("\n");
  return /^WEBVTT(?:[ \t]|$)/.test(lines[0]!) ? vtt : `WEBVTT\n\n${vtt.trim()}\n`;
}

export async function listCaptions(db: QueryExecutor, videoId: string): Promise<CaptionTrack[]> {
  const res = await db.query<CaptionTrack>(
    "SELECT language, label FROM video_captions WHERE video_id = $1 ORDER BY language",
    [videoId],
  );
  return res.rows;
}

export async function findCaptions(
  db: QueryExecutor,
  videoId: string,
  language: string,
): Promise<(CaptionTrack & { content: string }) | null> {
  const res = await db.query<CaptionTrack & { content: string }>(
    "SELECT language, label, content FROM video_captions WHERE video_id = $1 AND language = $2",
    [videoId, language],
  );
  return res.rows[0] ?? null;
}
