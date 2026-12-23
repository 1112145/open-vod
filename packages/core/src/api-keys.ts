import type { QueryExecutor } from "./db/client.js";
import type { ApiKeyRow } from "./db/types.js";
import type { ApiKeyScope } from "./schemas.js";
import { generateToken } from "./tokens.js";

export const API_KEY_PREFIX = "ovk_";

/** Creates an API key of a library. The key is returned once; only its hash is stored. */
export async function createApiKey(
  db: QueryExecutor,
  params: {
    libraryId: string;
    name: string;
    scope: ApiKeyScope;
    expiresAt?: Date | null;
    createdBy?: string | null;
  },
): Promise<{ key: string; apiKey: ApiKeyRow }> {
  const { token, hash } = generateToken(API_KEY_PREFIX);
  const res = await db.query<ApiKeyRow>(
    `INSERT INTO api_keys (library_id, name, key_prefix, key_hash, scope, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      params.libraryId,
      params.name,
      // Enough to recognise a key in a list, far too little to guess the rest.
      token.slice(0, API_KEY_PREFIX.length + 6),
      hash,
      params.scope,
      params.expiresAt ?? null,
      params.createdBy ?? null,
    ],
  );
  return { key: token, apiKey: res.rows[0]! };
}
