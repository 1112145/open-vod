import {
  type ApiKeyScope,
  ApiKeyScopeSchema,
  createApiKey as insertApiKey,
  findDefaultLibrary,
  parseDurationSeconds,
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

export async function createApiKey(args: string[]): Promise<void> {
  const { values, positionals } = readArgs(
    args,
    { scope: { type: "string" }, "expires-in": { type: "string" } },
    ["name"],
  );
  const name = positionals[0]!.trim();
  if (!name) throw new UsageError("Give the key a name, so you can recognise it later");
  const scope = readScope(values.scope);
  const expiresAt = readExpiry(values["expires-in"]);

  await withDatabase(async (pool) => {
    const library = await findDefaultLibrary(pool);
    if (!library) {
      throw new Error("There is no library yet. Start the API once: it sets up the first one");
    }
    const { key } = await insertApiKey(pool, { libraryId: library.id, name, scope, expiresAt });
    say(
      `Created the API key "${name}" (${scope})${expiresAt ? `, valid until ${formatDate(expiresAt)}` : ""}. ` +
        "It is shown only now:",
    );
    print(key);
  });
}
