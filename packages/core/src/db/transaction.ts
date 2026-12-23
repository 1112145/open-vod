import type { Pool, PoolClient } from "pg";

/** Runs `fn` in one transaction: commits when it resolves, rolls back when it throws. */
export async function withTransaction<T>(
  pool: Pick<Pool, "connect">,
  fn: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Reports whether a query failed because of a unique constraint (optionally a specific one). */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { code?: unknown; constraint?: unknown };
  return err.code === "23505" && (constraint === undefined || err.constraint === constraint);
}
