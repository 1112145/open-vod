import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { unwrapKey, wrapKey } from "./crypto.js";
import type { QueryExecutor } from "./db/client.js";
import { isUniqueViolation, withTransaction } from "./db/transaction.js";
import type { LibraryRow } from "./db/types.js";
import { uuidv7 } from "./id.js";
import type { EmbedSecretEntry } from "./schemas.js";

// Arbitrary fixed key: replicas that boot together must not both create the first library.
const DEFAULT_LIBRARY_LOCK_KEY = 1_869_506_111;

const MAX_SLUG_LENGTH = 60;

export type LibraryErrorCode =
  | "invalid_slug"
  | "slug_taken"
  | "library_not_empty"
  | "last_library";

/** A library cannot be added or deleted. The message is written for the person who tried. */
export class LibraryError extends Error {
  constructor(
    readonly code: LibraryErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LibraryError";
  }
}

export interface EmbedSecret {
  kid: string;
  secret: string;
  createdAt: string;
}

function embedSecretAad(libraryId: string, kid: string): string {
  return `library:${libraryId}:embed_secret:${kid}`;
}

function createEmbedSecretEntry(libraryId: string, masterKey: Buffer): EmbedSecretEntry {
  const kid = `k_${randomBytes(6).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  return {
    kid,
    secretWrapped: wrapKey(Buffer.from(secret, "utf8"), embedSecretAad(libraryId, kid), masterKey),
    createdAt: new Date().toISOString(),
  };
}

/** Unwraps every embed secret of a library, newest last. */
export function unwrapEmbedSecrets(
  library: Pick<LibraryRow, "id" | "embed_secrets">,
  masterKey: Buffer,
): EmbedSecret[] {
  return library.embed_secrets.map((entry) => ({
    kid: entry.kid,
    secret: unwrapKey(
      entry.secretWrapped,
      embedSecretAad(library.id, entry.kid),
      masterKey,
    ).toString("utf8"),
    createdAt: entry.createdAt,
  }));
}

/**
 * Turns a name into the short name used in addresses: "Đào tạo nội bộ" becomes "dao-tao-noi-bo".
 * Names without any Latin letter or digit give an empty string.
 */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
}

/**
 * Creates a library together with its first embed secret. Its short name is part of every embed
 * code, so it is chosen here and never changes.
 */
export async function createLibrary(
  db: QueryExecutor,
  params: { name: string; slug: string; masterKey: Buffer },
): Promise<LibraryRow> {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(params.slug) || params.slug.length > MAX_SLUG_LENGTH) {
    throw new LibraryError(
      "invalid_slug",
      `Choose a short name of at most ${MAX_SLUG_LENGTH} characters: a-z, 0-9 and single hyphens, for example "internal-training"`,
    );
  }
  const id = uuidv7();
  try {
    const res = await db.query<LibraryRow>(
      `INSERT INTO libraries (id, name, slug, embed_secrets)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING *`,
      [
        id,
        params.name,
        params.slug,
        JSON.stringify([createEmbedSecretEntry(id, params.masterKey)]),
      ],
    );
    return res.rows[0]!;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new LibraryError(
        "slug_taken",
        `Another library already has the short name "${params.slug}"`,
      );
    }
    throw error;
  }
}

/**
 * Deletes a library with its API keys, collections and playback history. Refused while files of
 * its videos are in storage, because nothing would remove them afterwards, and for the last one.
 * Returns false when it does not exist.
 */
export async function deleteLibrary(
  pool: Pick<Pool, "connect">,
  libraryId: string,
): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    // Two requests must not each delete "the other" library, and no video may be added meanwhile.
    const libraries = await tx.query<{ id: string }>(
      "SELECT id FROM libraries ORDER BY id FOR UPDATE",
    );
    if (!libraries.rows.some((library) => library.id === libraryId)) return false;
    if (libraries.rows.length === 1) {
      throw new LibraryError("last_library", "This is the only library. Add another one first");
    }
    const videos = await tx.query<{ kept: boolean }>(
      `SELECT bool_and(deleted_at IS NOT NULL) AS kept FROM videos
       WHERE library_id = $1 AND purged_at IS NULL HAVING count(*) > 0`,
      [libraryId],
    );
    if (videos.rows[0]) {
      throw new LibraryError(
        "library_not_empty",
        videos.rows[0].kept
          ? "Files of deleted videos are still kept for a while. Try again once they are removed"
          : "This library still has videos. Delete them first",
      );
    }
    await tx.query("DELETE FROM libraries WHERE id = $1", [libraryId]);
    return true;
  });
}

/**
 * Makes sure an instance has a library and that every library has an embed secret, so a fresh
 * install works without a setup step. Safe to run at every start and on several replicas at once.
 */
export async function ensureDefaultLibrary(
  pool: Pick<Pool, "connect">,
  masterKey: Buffer,
): Promise<void> {
  await withTransaction(pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [DEFAULT_LIBRARY_LOCK_KEY]);

    const existing = await tx.query<LibraryRow>("SELECT * FROM libraries ORDER BY created_at, id");
    if (existing.rows.length === 0) {
      await createLibrary(tx, { name: "Default", slug: "default", masterKey });
      return;
    }

    for (const library of existing.rows) {
      if (library.embed_secrets.length > 0) continue;
      await tx.query("UPDATE libraries SET embed_secrets = $2::jsonb WHERE id = $1", [
        library.id,
        JSON.stringify([createEmbedSecretEntry(library.id, masterKey)]),
      ]);
    }
  });
}

/** Every library, oldest first. */
export async function listLibraries(db: QueryExecutor): Promise<LibraryRow[]> {
  return (await db.query<LibraryRow>("SELECT * FROM libraries ORDER BY created_at, id")).rows;
}

/** The library people work in when they do not name one: the oldest. */
export async function findDefaultLibrary(db: QueryExecutor): Promise<LibraryRow | null> {
  const res = await db.query<LibraryRow>(
    "SELECT * FROM libraries ORDER BY created_at, id LIMIT 1",
  );
  return res.rows[0] ?? null;
}

export async function findLibrary(db: QueryExecutor, id: string): Promise<LibraryRow | null> {
  const res = await db.query<LibraryRow>("SELECT * FROM libraries WHERE id = $1", [id]);
  return res.rows[0] ?? null;
}

export async function findLibraryBySlug(
  db: QueryExecutor,
  slug: string,
): Promise<LibraryRow | null> {
  const res = await db.query<LibraryRow>("SELECT * FROM libraries WHERE slug = $1", [slug]);
  return res.rows[0] ?? null;
}

/**
 * Normalizes an origin such as "https://Learn.example.com/" to "https://learn.example.com".
 * Returns null for anything that is not a plain http(s) origin.
 */
export function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const isPlainOrigin =
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password &&
    !url.hostname.includes("*");
  return isPlainOrigin ? url.origin : null;
}
