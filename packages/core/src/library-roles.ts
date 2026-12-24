import type { QueryExecutor } from "./db/client.js";
import type { LibraryRole } from "./schemas.js";

/** Library ID to role. */
export type LibraryRoles = Readonly<Record<string, LibraryRole>>;

export interface LibraryRoleRow {
  user_id: string;
  library_id: string;
  library_slug: string;
  role: LibraryRole;
}

/** The library roles of one user, or of everyone. */
export async function listLibraryRoles(
  db: QueryExecutor,
  userId?: string,
): Promise<LibraryRoleRow[]> {
  const res = await db.query<LibraryRoleRow>(
    `SELECT r.user_id, r.library_id, l.slug AS library_slug, r.role
     FROM library_roles r JOIN libraries l ON l.id = r.library_id
     WHERE $1::uuid IS NULL OR r.user_id = $1
     ORDER BY l.created_at, l.id`,
    [userId ?? null],
  );
  return res.rows;
}

export async function getLibraryRoles(db: QueryExecutor, userId: string): Promise<LibraryRoles> {
  const rows = await listLibraryRoles(db, userId);
  return Object.fromEntries(rows.map((row) => [row.library_id, row.role]));
}

/** Replaces all library roles of a user. Libraries that are gone are left out. */
export async function setLibraryRoles(
  tx: QueryExecutor,
  userId: string,
  roles: LibraryRoles,
): Promise<void> {
  await tx.query(
    `DELETE FROM library_roles WHERE user_id = $1 AND NOT ($2::jsonb ? library_id::text)`,
    [userId, JSON.stringify(roles)],
  );
  await tx.query(
    `INSERT INTO library_roles (user_id, library_id, role)
     SELECT $1, l.id, r.value
     FROM jsonb_each_text($2::jsonb) r JOIN libraries l ON l.id::text = r.key
     ON CONFLICT (user_id, library_id) DO UPDATE SET role = excluded.role`,
    [userId, JSON.stringify(roles)],
  );
}

/** Turns library short names into IDs. Returns the names that do not exist separately. */
export async function resolveLibraryRoles(
  db: QueryExecutor,
  bySlug: Readonly<Record<string, LibraryRole>>,
): Promise<{ roles: LibraryRoles; unknown: string[] }> {
  const slugs = Object.keys(bySlug);
  if (slugs.length === 0) return { roles: {}, unknown: [] };
  const res = await db.query<{ id: string; slug: string }>(
    "SELECT id, slug FROM libraries WHERE slug = ANY($1::text[])",
    [slugs],
  );
  const known = new Set(res.rows.map(({ slug }) => slug));
  return {
    roles: Object.fromEntries(res.rows.map(({ id, slug }) => [id, bySlug[slug]!])),
    unknown: slugs.filter((slug) => !known.has(slug)),
  };
}
