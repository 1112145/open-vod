import { createDbPool, parseMigrationEnv } from "@open-vod/core";

type Pool = ReturnType<typeof createDbPool>;

/** Runs something against the instance's own database, for commands only an operator can use. */
export async function withDatabase<T>(run: (pool: Pool) => Promise<T>): Promise<T> {
  const { DATABASE_URL } = parseMigrationEnv(process.env);
  const pool = createDbPool(DATABASE_URL);
  try {
    return await run(pool);
  } catch (error) {
    // undefined_table
    if ((error as { code?: unknown } | null)?.code === "42P01") {
      throw new Error("The database is not set up yet. Run: open-vod migrate", { cause: error });
    }
    throw error;
  } finally {
    await pool.end();
  }
}
