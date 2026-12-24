import {
  type ApiKeyScope,
  ApiKeyScopeSchema,
  createApiKey as insertApiKey,
  type LibraryRow,
  listLibraries,
  OPERATOR,
  parseDurationSeconds,
  type QueryExecutor,
  recordAudit,
} from "@open-vod/core";
import { withDatabase } from "../database.js";
import { formatDate, print, say } from "../output.js";
import { readArgs, UsageError } from "../usage.js";

function readScope(raw: string | undefined): ApiKeyScope {
  const parsed = ApiKeyScopeSchema.safeParse(raw ?? "full");
  if (!parsed.success) {
    throw new UsageError(`--scope must be one of: ${ApiKeyScopeSchema.options.join(", ")}`);
  }
  return parsed.data;
}

function readExpiry(raw: string | undefined): Date | null {
  if (raw === undefined) return null;
  try {
    return new Date(Date.now() + parseDurationSeconds(raw) * 1000);
  } catch {
    throw new UsageError("--expires-in must be a duration such as 90d or 12h");
  }
}

/** The named library, or the oldest one, which is the only one on most instances. */
async function requireLibrary(db: QueryExecutor, slug: string | undefined): Promise<LibraryRow> {
  const libraries = await listLibraries(db);
  if (libraries.length === 0) {
    throw new Error("There is no library yet. Start the API once: it sets up the first one");
  }
  const library = slug === undefined ? libraries[0] : libraries.find((row) => row.slug === slug);
  if (!library) {
    const known = libraries.map((row) => row.slug).join(", ");
    throw new Error(`There is no library "${slug}". Choose one of: ${known}`);
  }
  return library;
}

export async function createApiKey(args: string[]): Promise<void> {
  const { values, positionals } = readArgs(
    args,
    { scope: { type: "string" }, "expires-in": { type: "string" }, library: { type: "string" } },
    ["name"],
  );
  const name = positionals[0]!.trim();
  if (!name) throw new UsageError("Give the key a name, so you can recognise it later");
  const scope = readScope(values.scope);
  const expiresAt = readExpiry(values["expires-in"]);

  await withDatabase(async (pool) => {
    const library = await requireLibrary(pool, values.library);
    const { key, apiKey } = await insertApiKey(pool, { libraryId: library.id, name, scope, expiresAt });
    await recordAudit(pool, {
      actor: OPERATOR,
      action: "api_key_created",
      library: { id: library.id, name: library.name },
      target: { id: apiKey.id, name },
      details: { scope },
    });
    say(
      `Created the API key "${name}" (${scope}) of the library "${library.name}"${expiresAt ? `, valid until ${formatDate(expiresAt)}` : ""}. ` +
        "It is shown only now:",
    );
    print(key);
  });
}
