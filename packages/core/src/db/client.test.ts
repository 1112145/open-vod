import type { QueryResult } from "pg";
import { describe, expect, it } from "vitest";
import { MasterKeyMismatchError } from "../crypto.js";
import {
  DatabaseSchemaNotMigratedError,
  type QueryExecutor,
  verifyOrInitMasterKeyCheck,
} from "./client.js";

const KEY_A = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_B = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function createInMemorySettingsDb(): QueryExecutor {
  const store = new Map<string, unknown>();

  return {
    async query(sql: string, params: readonly unknown[] = []): Promise<QueryResult> {
      if (sql.startsWith("SELECT value FROM instance_settings")) {
        const key = String(params[0]);
        if (!store.has(key)) {
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }
        return { rows: [{ value: store.get(key) }], rowCount: 1 } as unknown as QueryResult;
      }

      if (sql.startsWith("INSERT INTO instance_settings")) {
        const key = String(params[0]);
        if (!store.has(key)) {
          store.set(key, JSON.parse(String(params[1])));
        }
        return { rows: [], rowCount: 1 } as unknown as QueryResult;
      }

      return { rows: [], rowCount: 0 } as unknown as QueryResult;
    },
  };
}

describe("verifyOrInitMasterKeyCheck", () => {
  it("initializes the check value on first startup and detects wrong keys afterwards", async () => {
    const db = createInMemorySettingsDb();

    await verifyOrInitMasterKeyCheck(db, KEY_A);
    await verifyOrInitMasterKeyCheck(db, KEY_A);

    await expect(verifyOrInitMasterKeyCheck(db, KEY_B)).rejects.toThrow(MasterKeyMismatchError);
  });

  it("raises DatabaseSchemaNotMigratedError when instance_settings does not exist", async () => {
    const unmigratedDb: QueryExecutor = {
      async query() {
        const err = new Error('relation "instance_settings" does not exist') as Error & {
          code?: string;
        };
        err.code = "42P01";
        throw err;
      },
    };

    await expect(verifyOrInitMasterKeyCheck(unmigratedDb, KEY_A)).rejects.toThrow(
      DatabaseSchemaNotMigratedError,
    );
  });
});
