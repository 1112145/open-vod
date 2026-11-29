import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcMigrationsDir = join(packageDir, "src", "db", "migrations");
const distMigrationsDir = join(packageDir, "dist", "db", "migrations");

mkdirSync(distMigrationsDir, { recursive: true });

for (const entry of readdirSync(srcMigrationsDir, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".sql")) {
    copyFileSync(join(srcMigrationsDir, entry.name), join(distMigrationsDir, entry.name));
  }
}
