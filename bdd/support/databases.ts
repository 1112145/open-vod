import { prepareQueues, runMigrations } from "@open-vod/core";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { stackEnv } from "./stack.js";

const serverUrl = stackEnv().OPEN_VOD_DATABASE_URL;
const templateName = `bdd_template_${process.pid}`;
let template: Promise<void> | undefined;
let count = 0;

const urlOf = (name: string): string => {
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return url.href;
};

async function run(sql: string): Promise<void> {
  const pool = new Pool({ connectionString: serverUrl, max: 1 });
  try {
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

/** Has the schema and the queues, but no data. Copying it is much faster than building it. */
async function createTemplate(): Promise<void> {
  await run(`CREATE DATABASE ${templateName}`);
  const pool = new Pool({ connectionString: urlOf(templateName) });
  const boss = new PgBoss({
    db: { executeSql: (text, values) => pool.query(text, values) },
    supervise: false,
    schedule: false,
  });
  await runMigrations(pool);
  await boss.start();
  await prepareQueues(boss);
  await boss.stop({ graceful: false });
  await pool.end();
}

/** A database with nothing in it but the current schema, or not even that. */
export async function createDatabase({ empty = false } = {}): Promise<string> {
  if (!empty) await (template ??= createTemplate());
  const name = `bdd_${process.pid}_${(count += 1)}`;
  await run(`CREATE DATABASE ${name}${empty ? "" : ` TEMPLATE ${templateName}`}`);
  return urlOf(name);
}

export async function dropDatabase(url: string): Promise<void> {
  await run(`DROP DATABASE IF EXISTS ${new URL(url).pathname.slice(1)} WITH (FORCE)`);
}

export async function dropTemplate(): Promise<void> {
  if (template) await dropDatabase(urlOf(templateName));
}

/** Call after the database server lost its data: the template is built again when needed. */
export function forgetTemplate(): void {
  template = undefined;
}
