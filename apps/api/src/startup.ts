import {
  DatabaseSchemaNotMigratedError,
  MasterKeyMismatchError,
  type QueryExecutor,
  verifyOrInitMasterKeyCheck,
} from "@open-vod/core";

/** Runs startup verification checks against Postgres before the HTTP server binds a port. */
export async function verifyApiStartup(
  db: QueryExecutor,
  keyEncryptionKey: string,
): Promise<void> {
  try {
    await verifyOrInitMasterKeyCheck(db, keyEncryptionKey);
  } catch (error) {
    if (error instanceof MasterKeyMismatchError || error instanceof DatabaseSchemaNotMigratedError) {
      throw error;
    }
    throw error;
  }
}
