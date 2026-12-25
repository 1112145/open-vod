import type { QueryExecutor } from "./db/client.js";
import type { AuditLogRow } from "./db/types.js";
import type { AuditAction, AuditActorType } from "./schemas.js";

export interface AuditActor {
  type: AuditActorType;
  id: string | null;
  /** An email address, or the name of an API key. */
  name: string;
}

export interface NewAuditEntry {
  actor: AuditActor;
  action: AuditAction;
  library?: { id: string; name: string } | undefined;
  /** What it was done to. The name is what people know it by. */
  target?: { id?: string | undefined; name: string } | undefined;
  details?: Record<string, unknown> | undefined;
  ipAddress?: string | null | undefined;
}

/** Whoever runs the command-line tool on the server. */
export const OPERATOR: AuditActor = { type: "operator", id: null, name: "Command line" };

const MAX_NAME_LENGTH = 500;

/** Adds an entry. Give it the transaction of the change, so there is never one without the other. */
export async function recordAudit(db: QueryExecutor, entry: NewAuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_type, actor_id, actor_name, action, library_id, library_name,
       target_id, target_name, details, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
    [
      entry.actor.type,
      entry.actor.id,
      entry.actor.name.slice(0, MAX_NAME_LENGTH),
      entry.action,
      entry.library?.id ?? null,
      entry.library?.name ?? null,
      entry.target?.id ?? null,
      entry.target?.name.slice(0, MAX_NAME_LENGTH) ?? null,
      JSON.stringify(entry.details ?? {}),
      entry.ipAddress ?? null,
    ],
  );
}

export interface AuditFilter {
  /** Part of the name of who did it, or of what it was done to. */
  person?: string | undefined;
  action?: AuditAction | undefined;
  from?: Date | undefined;
  /** Exclusive. */
  to?: Date | undefined;
  /** ID of the last entry of the previous page. */
  after?: string | undefined;
  limit: number;
}

/** Newest first. */
export async function findAuditEntries(
  db: QueryExecutor,
  filter: AuditFilter,
): Promise<AuditLogRow[]> {
  const res = await db.query<AuditLogRow>(
    `SELECT * FROM audit_log
     WHERE ($1::text IS NULL OR strpos(lower(actor_name), lower($1)) > 0
              OR strpos(lower(target_name), lower($1)) > 0)
       AND ($2::text IS NULL OR action = $2)
       AND ($3::timestamptz IS NULL OR created_at >= $3)
       AND ($4::timestamptz IS NULL OR created_at < $4)
       AND ($5::uuid IS NULL
              OR (created_at, id) < (SELECT created_at, id FROM audit_log WHERE id = $5))
     ORDER BY created_at DESC, id DESC
     LIMIT $6`,
    [
      filter.person ?? null,
      filter.action ?? null,
      filter.from ?? null,
      filter.to ?? null,
      filter.after ?? null,
      filter.limit,
    ],
  );
  return res.rows;
}
