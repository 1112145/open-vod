import { MasterKeyMismatchError } from "@open-vod/core";
import { describe, expect, it } from "vitest";
import { verifyApiStartup } from "./startup.js";

const KEY_A = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_B = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("verifyApiStartup", () => {
  it("passes with matching KEY_ENCRYPTION_KEY and fails with MasterKeyMismatchError otherwise", async () => {
    let stored: unknown;
    const db = {
      async query(sql: string, params: readonly unknown[] = []) {
        if (sql.startsWith("SELECT value FROM instance_settings")) {
          return {
            rows: stored !== undefined ? [{ value: stored }] : [],
            rowCount: stored !== undefined ? 1 : 0,
          };
        }
        if (sql.startsWith("INSERT INTO instance_settings")) {
          if (stored === undefined) {
            stored = JSON.parse(String(params[1]));
          }
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as Parameters<typeof verifyApiStartup>[0];

    await expect(verifyApiStartup(db, KEY_A)).resolves.toBeUndefined();
    await expect(verifyApiStartup(db, KEY_B)).rejects.toThrow(MasterKeyMismatchError);
  });
});
