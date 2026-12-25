#!/usr/bin/env node
import { existsSync } from "node:fs";
import { createOwner, resetPassword, resetTwoFactor, signInLink } from "./commands/accounts.js";
import { createApiKey } from "./commands/api-key.js";
import { importFolder } from "./commands/import.js";
import { importList } from "./commands/import-list.js";
import { migrate } from "./commands/migrate.js";
import { repackage } from "./commands/repackage.js";
import { UsageError } from "./usage.js";

const HELP_TEXT = `open-vod: operate an open-vod instance

On the server (needs DATABASE_URL, so run it in the API container):
  open-vod migrate [--status]            Update the database schema, or show what is pending
  open-vod create-owner <email>          Create an owner and print a link to choose a password
      --name <name>
      --password-stdin                   Read the password from standard input instead
  open-vod reset-password <email>        Sign someone out everywhere and print a new password link
  open-vod reset-two-factor <email>      Turn two-factor off for someone who lost their device
  open-vod sign-in-link <email>          Print a link that signs someone in once
  open-vod create-api-key <name>         Create an API key and print it
      --scope full|playback              playback keys only create playback sessions
      --expires-in <duration>            For example 90d
      --library <short name>             The oldest library when left out

Anywhere (needs OPEN_VOD_API_URL and OPEN_VOD_API_KEY):
  open-vod import <folder>               Upload every video in a folder; run again to continue
      --collections                      Turn sub-folders into collections
      --mapping <file.csv|file.json>     Write which file became which video
      --parallel <n>                     Files and parts to send at the same time (default 4)
  open-vod import-list <file.json>       Have the server fetch videos from another host; "-" reads
                                         standard input. docs/migration.md has the format
      --mapping <file.csv|file.json>     Write which old ID became which video
  open-vod repackage <video-id>...       Encrypt the files of videos again, without encoding
  open-vod repackage --all
`;

const COMMANDS: Record<string, (args: string[]) => Promise<void>> = {
  migrate,
  "create-owner": createOwner,
  "reset-password": resetPassword,
  "reset-two-factor": resetTwoFactor,
  "sign-in-link": signInLink,
  "create-api-key": createApiKey,
  import: importFolder,
  "import-list": importList,
  repackage,
};

async function main(): Promise<void> {
  const [name, ...args] = process.argv.slice(2);
  if (name === undefined || ["help", "--help", "-h"].includes(name) || args.includes("--help")) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new UsageError(`Unknown command: ${name}`);
  // Variables that are already set win over the file.
  if (existsSync(".env")) process.loadEnvFile(".env");
  await command(args);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  if (error instanceof UsageError) console.error("\nSee: open-vod --help");
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
