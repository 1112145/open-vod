import { Pool, type QueryResult, type QueryResultRow } from "pg";
import {
  createMasterKeyCheckValue,
  MASTER_KEY_CHECK_SETTING_KEY,
  parseMasterKey,
  verifyMasterKeyCheckValue,
} from "../crypto.js";

export interface QueryExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<T>>;
}

export interface DbPoolOptions {
  connectionTimeoutMillis?: number;
  max?: number;
}

/** Thrown when an application connects before database schema migrations have been applied. */
export class DatabaseSchemaNotMigratedError extends Error {
  constructor(
    message = 'Database schema is not initialized. Run "open-vod migrate" before starting.',
  ) {
    super(message);
    this.name = "DatabaseSchemaNotMigratedError";
  }
}

/** Creates a Postgres connection pool with safe defaults. */
export function createDbPool(databaseUrl: string, options: DbPoolOptions = {}): Pool {
  return new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 2000,
    ...(options.max !== undefined ? { max: options.max } : {}),
  });
}

function isUndefinedTableError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "42P01"
  );
}

/**
 * Verifies KEY_ENCRYPTION_KEY against the stored instance check value, or stores it on first boot.
 * Uses INSERT ... ON CONFLICT DO NOTHING and re-reads so concurrent startups stay race-free.
 */
export async function verifyOrInitMasterKeyCheck(
  db: QueryExecutor,
  rawMasterKey: string | Buffer,
): Promise<void> {
  const masterKey =
    typeof rawMasterKey === "string" ? parseMasterKey(rawMasterKey) : rawMasterKey;

  let existing: QueryResult<{ value: unknown }>;
  try {
    existing = await db.query<{ value: unknown }>(
      "SELECT value FROM instance_settings WHERE key = $1",
      [MASTER_KEY_CHECK_SETTING_KEY],
    );
  } catch (error) {
    if (isUndefinedTableError(error)) {
      throw new DatabaseSchemaNotMigratedError();
    }
    throw error;
  }

  const firstRow = existing.rows[0];
  if (firstRow !== undefined) {
    verifyMasterKeyCheckValue(firstRow.value, masterKey);
    return;
  }

  const initialValue = createMasterKeyCheckValue(masterKey);
  await db.query(
    `INSERT INTO instance_settings (key, value)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    [MASTER_KEY_CHECK_SETTING_KEY, JSON.stringify(initialValue)],
  );

  const afterInsert = await db.query<{ value: unknown }>(
    "SELECT value FROM instance_settings WHERE key = $1",
    [MASTER_KEY_CHECK_SETTING_KEY],
  );
  const storedRow = afterInsert.rows[0];
  if (storedRow === undefined) {
    throw new Error("Failed to persist or read master_key_check setting");
  }

  verifyMasterKeyCheckValue(storedRow.value, masterKey);
}
