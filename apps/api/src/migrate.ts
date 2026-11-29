import { createDbPool, parseMigrationEnv, runMigrations } from "@open-vod/core";

async function migrate(): Promise<void> {
  const { DATABASE_URL } = parseMigrationEnv();
  const pool = createDbPool(DATABASE_URL, { connectionTimeoutMillis: 5000 });

  try {
    const result = await runMigrations(pool);
    if (result.applied.length === 0) {
      console.log(
        `open-vod database is up to date (${result.alreadyApplied.length} migration(s) applied).`,
      );
      return;
    }
    for (const migration of result.applied) {
      console.log(`open-vod applied migration: ${migration.filename}`);
    }
  } finally {
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error("Database migration failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
