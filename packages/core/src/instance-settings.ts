import { z } from "zod";
import type { QueryExecutor } from "./db/client.js";

const KEY = "settings";

const InstanceSettingsSchema = z.object({
  /** Everyone who signs in with a password must also use two-factor authentication. */
  requireTwoFactor: z.boolean().default(false),
});
export type InstanceSettings = z.infer<typeof InstanceSettingsSchema>;

/** What owners decide for the whole instance, as opposed to what the operator configures. */
export async function getInstanceSettings(db: QueryExecutor): Promise<InstanceSettings> {
  const res = await db.query<{ value: unknown }>(
    "SELECT value FROM instance_settings WHERE key = $1",
    [KEY],
  );
  return InstanceSettingsSchema.parse(res.rows[0]?.value ?? {});
}

export async function updateInstanceSettings(
  db: QueryExecutor,
  changes: { [K in keyof InstanceSettings]?: InstanceSettings[K] | undefined },
): Promise<InstanceSettings> {
  const res = await db.query<{ value: unknown }>(
    `INSERT INTO instance_settings (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = instance_settings.value || excluded.value
     RETURNING value`,
    [KEY, JSON.stringify(changes)],
  );
  return InstanceSettingsSchema.parse(res.rows[0]!.value);
}

/** Signs out everyone who came in with a password alone. */
export async function revokePasswordOnlySessions(db: QueryExecutor): Promise<void> {
  await db.query(
    `UPDATE user_sessions s SET revoked_at = now()
     FROM users u
     WHERE u.id = s.user_id AND NOT u.totp_enabled AND s.provider = 'local' AND s.revoked_at IS NULL`,
  );
}
