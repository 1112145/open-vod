import { existsSync } from "node:fs";
import {
  createDbPool,
  getMigrationStatus,
  parseMigrationEnv,
  runMigrations,
} from "@open-vod/core";

const args = process.argv.slice(2);
const [command, ...rest] = args;

const HELP_TEXT = `open-vod CLI

Usage:
  open-vod migrate [--status]   Run pending database schema migrations
  open-vod create-owner         Create the initial owner account
  open-vod import               Bulk import videos from a local folder
`;

function loadOptionalDotEnv(): void {
  if (!process.env.DATABASE_URL && existsSync(".env")) {
    process.loadEnvFile(".env");
  }
}

async function handleMigrate(flags: readonly string[]): Promise<void> {
  loadOptionalDotEnv();
  const { DATABASE_URL } = parseMigrationEnv(process.env);
  const pool = createDbPool(DATABASE_URL);

  try {
    if (flags.includes("--status")) {
      const status = await getMigrationStatus(pool);
      console.log(`Applied migrations (${status.applied.length}):`);
      for (const row of status.applied) {
        console.log(`  - ${row.version}_${row.name}`);
      }
      console.log(`Pending migrations (${status.pending.length}):`);
      for (const migration of status.pending) {
        console.log(`  - ${migration.filename}`);
      }
      return;
    }

    const result = await runMigrations(pool);
    if (result.applied.length === 0) {
      console.log(
        `Database is up to date (${result.alreadyApplied.length} migration(s) applied).`,
      );
      return;
    }

    for (const migration of result.applied) {
      console.log(`Applied migration ${migration.filename}`);
    }
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  switch (command) {
    case "migrate":
      await handleMigrate(rest);
      break;
    case "create-owner":
    case "import":
      console.log(`Command "${command}" is scaffolded and ready for implementation.`);
      break;
    case "--help":
    case "-h":
    case undefined:
      console.log(HELP_TEXT);
      break;
    default:
      console.error(`Unknown command: ${command}\n\n${HELP_TEXT}`);
      process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
