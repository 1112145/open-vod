import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool, PoolClient, QueryResult } from "pg";
import { describe, expect, it } from "vitest";
import { loadMigrations, MigrationChecksumError, runMigrations } from "./migrator.js";

function createFakePool(initialRows: Array<{
  version: string;
  name: string;
  checksum: string;
  applied_at: Date;
}> = []) {
  const executed: string[] = [];
  const applied = [...initialRows];

  const client = {
    async query(sql: string, params?: readonly unknown[]): Promise<QueryResult> {
      executed.push(sql.trim());
      if (sql.includes("SELECT version, name, checksum, applied_at FROM schema_migrations")) {
        return { rows: applied, rowCount: applied.length } as unknown as QueryResult;
      }
      if (sql.startsWith("INSERT INTO schema_migrations") && params) {
        applied.push({
          version: String(params[0]),
          name: String(params[1]),
          checksum: String(params[2]),
          applied_at: new Date(),
        });
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult;
    },
    release(): void {},
  } as unknown as PoolClient;

  const pool = {
    async connect(): Promise<PoolClient> {
      return client;
    },
  } as unknown as Pool;

  return { pool, executed, applied };
}

describe("migrator", () => {
  it("loads the initial schema migration with all 13 core tables", () => {
    const migrations = loadMigrations();
    expect(migrations.length).toBeGreaterThanOrEqual(1);
    const initial = migrations[0]!;
    expect(initial.version).toBe("0001");
    expect(initial.name).toBe("initial_schema");

    for (const table of [
      "instance_settings",
      "users",
      "user_identities",
      "user_sessions",
      "invitations",
      "libraries",
      "api_keys",
      "collections",
      "videos",
      "video_versions",
      "content_keys",
      "uploads",
      "playback_sessions",
      "webhook_deliveries",
    ]) {
      expect(initial.sql).toContain(`CREATE TABLE ${table} (`);
    }
  });

  it("applies pending migrations under an advisory lock and skips already applied ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openvod-mig-"));
    try {
      writeFileSync(join(dir, "0001_first.sql"), "CREATE TABLE t1 (id UUID PRIMARY KEY);");
      writeFileSync(join(dir, "0002_second.sql"), "CREATE TABLE t2 (id UUID PRIMARY KEY);");

      const firstRun = createFakePool();
      const res1 = await runMigrations(firstRun.pool, { migrationsDir: dir });
      expect(res1.applied.map((m) => m.version)).toEqual(["0001", "0002"]);
      expect(res1.alreadyApplied).toEqual([]);
      expect(firstRun.executed.some((s) => s.includes("pg_advisory_lock"))).toBe(true);
      expect(firstRun.executed.some((s) => s.includes("pg_advisory_unlock"))).toBe(true);

      const secondRun = createFakePool(firstRun.applied);
      const res2 = await runMigrations(secondRun.pool, { migrationsDir: dir });
      expect(res2.applied).toEqual([]);
      expect(res2.alreadyApplied).toEqual(["0001", "0002"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects checksum drift on an already applied migration", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openvod-mig-drift-"));
    try {
      writeFileSync(join(dir, "0001_first.sql"), "CREATE TABLE t1 (id UUID PRIMARY KEY);");
      const { pool } = createFakePool([
        {
          version: "0001",
          name: "first",
          checksum: "different-checksum",
          applied_at: new Date(),
        },
      ]);

      await expect(runMigrations(pool, { migrationsDir: dir })).rejects.toThrow(
        MigrationChecksumError,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
