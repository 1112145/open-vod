import { createHash } from "node:crypto";
import type { QueryExecutor } from "./db/client.js";
import type { LibraryRow } from "./db/types.js";

/** What the column `player_theme` of a library holds. */
export interface PlayerTheme {
  /** "#rrggbb" in lower case. */
  accentColor?: string | null;
  /** Of the logo in `library_logos`. */
  logoVersion?: string | null;
}

export interface Logo {
  contentType: string;
  data: Buffer;
}

/** The kind of image, told by its first bytes, because names and headers say anything. */
export function detectImageType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

/** Stores the logo of a library, or removes it, and returns the library as it is then. */
export async function saveLogo(
  tx: QueryExecutor,
  libraryId: string,
  logo: Logo | null,
): Promise<LibraryRow> {
  const version = logo && createHash("sha256").update(logo.data).digest("hex").slice(0, 16);
  if (logo) {
    await tx.query(
      `INSERT INTO library_logos (library_id, version, content_type, data) VALUES ($1, $2, $3, $4)
       ON CONFLICT (library_id) DO UPDATE
         SET version = EXCLUDED.version, content_type = EXCLUDED.content_type, data = EXCLUDED.data`,
      [libraryId, version, logo.contentType, logo.data],
    );
  } else {
    await tx.query("DELETE FROM library_logos WHERE library_id = $1", [libraryId]);
  }
  const res = await tx.query<LibraryRow>(
    `UPDATE libraries SET player_theme = player_theme || jsonb_build_object('logoVersion', $2::text)
     WHERE id = $1 RETURNING *`,
    [libraryId, version],
  );
  return res.rows[0]!;
}

export async function findLogo(
  db: QueryExecutor,
  libraryId: string,
  version: string,
): Promise<Logo | null> {
  const res = await db.query<{ content_type: string; data: Buffer }>(
    "SELECT content_type, data FROM library_logos WHERE library_id = $1 AND version = $2",
    [libraryId, version],
  );
  const row = res.rows[0];
  return row ? { contentType: row.content_type, data: row.data } : null;
}
