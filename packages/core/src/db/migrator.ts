import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "pg";
import { sha256Hex } from "../crypto.js";
import type { QueryExecutor } from "./client.js";

const MIGRATION_FILE_RE = /^(\d{4,})_([a-z0-9_]+)\.sql$/;
// Arbitrary fixed 32-bit lock key for serializing open-vod schema migrations.
const MIGRATION_ADVISORY_LOCK_KEY = 1_869_506_110;

export interface MigrationDefinition {
  version: string;
  name: string;
  filename: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigration {
  version: string;
  name: string;
  checksum: string;
  appliedAt: Date;
}

export interface MigrationRunResult {
  applied: MigrationDefinition[];
  alreadyApplied: string[];
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  pending: MigrationDefinition[];
}

export interface MigratorOptions {
  migrationsDir?: string;
}

/** Thrown when a previously applied migration file no longer matches its recorded checksum. */
export class MigrationChecksumError extends Error {
  constructor(version: string, expected: string, actual: string) {
    super(
      `Checksum mismatch for applied migration ${version}: expected ${expected}, found ${actual}`,
    );
    this.name = "MigrationChecksumError";
  }
}

export function getDefaultMigrationsDir(): string {
  return fileURLToPath(new URL("./migrations", import.meta.url));
}

/** Loads and validates versioned SQL migrations from disk in ascending version order. */
export function loadMigrations(
  migrationsDir = getDefaultMigrationsDir(),
): MigrationDefinition[] {
  const entries = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const seenVersions = new Set<string>();
  const migrations: MigrationDefinition[] = [];

  for (const entry of entries) {
    const match = MIGRATION_FILE_RE.exec(entry.name);
    if (!match) {
      throw new Error(
        `Invalid migration filename "${entry.name}". Expected format NNNN_name.sql (lowercase snake_case).`,
      );
    }

    const version = match[1]!;
    const name = match[2]!;
    if (seenVersions.has(version)) {
      throw new Error(`Duplicate migration version "${version}" in ${migrationsDir}`);
    }
    seenVersions.add(version);

    const sql = readFileSync(join(migrationsDir, entry.name), "utf8");
    migrations.push({
      version,
      name,
      filename: entry.name,
      sql,
      checksum: sha256Hex(sql),
    });
  }

  return migrations;
}

async function ensureMigrationsTable(client: QueryExecutor): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function readAppliedMigrations(client: QueryExecutor): Promise<AppliedMigration[]> {
  const result = await client.query<{
    version: string;
    name: string;
    checksum: string;
    applied_at: Date;
  }>("SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC");

  return result.rows.map((row) => ({
    version: row.version,
    name: row.name,
    checksum: row.checksum,
    appliedAt: row.applied_at,
  }));
}

async function applyPendingMigrations(
  client: Pick<PoolClient, "query">,
  migrations: readonly MigrationDefinition[],
): Promise<MigrationRunResult> {
  await ensureMigrationsTable(client);
  const existingRows = await readAppliedMigrations(client);
  const existingByVersion = new Map(existingRows.map((row) => [row.version, row]));

  const applied: MigrationDefinition[] = [];
  const alreadyApplied: string[] = [];

  for (const migration of migrations) {
    const recorded = existingByVersion.get(migration.version);
    if (recorded) {
      if (recorded.checksum !== migration.checksum) {
        throw new MigrationChecksumError(
          migration.version,
          recorded.checksum,
          migration.checksum,
        );
      }
      alreadyApplied.push(migration.version);
      continue;
    }

    await client.query("BEGIN");
    try {
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
        [migration.version, migration.name, migration.checksum],
      );
      await client.query("COMMIT");
      applied.push(migration);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  }

  return { applied, alreadyApplied };
}

/**
 * Applies all pending SQL migrations safely under a Postgres session advisory lock.
 * Safe to invoke concurrently across replicas or repeatedly in upgrades.
 */
export async function runMigrations(
  pool: Pick<Pool, "connect">,
  options: MigratorOptions = {},
): Promise<MigrationRunResult> {
  const migrations = loadMigrations(options.migrationsDir);
  const client = await pool.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_ADVISORY_LOCK_KEY]);
    try {
      return await applyPendingMigrations(client, migrations);
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_ADVISORY_LOCK_KEY]).catch(
        () => {},
      );
    }
  } finally {
    client.release();
  }
}

/** Inspects applied and pending migrations without modifying the database. */
export async function getMigrationStatus(
  db: QueryExecutor,
  options: MigratorOptions = {},
): Promise<MigrationStatus> {
  const migrations = loadMigrations(options.migrationsDir);
  const tableCheck = await db.query<{ exists: string | null }>(
    "SELECT to_regclass('public.schema_migrations')::text AS exists",
  );

  if (!tableCheck.rows[0]?.exists) {
    return { applied: [], pending: migrations };
  }

  const applied = await readAppliedMigrations(db);
  const appliedVersions = new Set(applied.map((row) => row.version));
  const pending = migrations.filter((migration) => !appliedVersions.has(migration.version));

  return { applied, pending };
}
