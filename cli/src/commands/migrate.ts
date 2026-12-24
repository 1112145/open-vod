import { getMigrationStatus, runMigrations } from "@open-vod/core";
import { withDatabase } from "../database.js";
import { print } from "../output.js";
import { readArgs } from "../usage.js";

export async function migrate(args: string[]): Promise<void> {
  const { values } = readArgs(args, { status: { type: "boolean" } }, []);

  await withDatabase(async (pool) => {
    if (values.status) {
      const status = await getMigrationStatus(pool);
      print(`Applied migrations (${status.applied.length}):`);
      for (const row of status.applied) print(`  - ${row.version}_${row.name}`);
      print(`Pending migrations (${status.pending.length}):`);
      for (const migration of status.pending) print(`  - ${migration.filename}`);
      return;
    }

    const result = await runMigrations(pool);
    if (result.applied.length === 0) {
      print(`Database is up to date (${result.alreadyApplied.length} migration(s) applied).`);
      return;
    }
    for (const migration of result.applied) print(`Applied migration ${migration.filename}`);
  });
}
