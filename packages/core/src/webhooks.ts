import { createHmac, randomBytes } from "node:crypto";
import { unwrapKey, wrapKey } from "./crypto.js";
import type { QueryExecutor } from "./db/client.js";
import type { LibraryRow, WebhookDeliveryRow } from "./db/types.js";
import { uuidv7 } from "./id.js";
import { enqueueJob, type JobSender } from "./queue.js";
import type { WebhookEvent } from "./schemas.js";

/** How long a delivery that fails is tried again, counted from the first attempt. */
export const WEBHOOK_RETRY_HOURS = 24;

const SECRET_PREFIX = "whsec_";

const secretAad = (libraryId: string): string => `library:${libraryId}:webhook_secret`;

/** A new secret in the form of Standard Webhooks, encrypted for the database. */
export function createWebhookSecret(libraryId: string, masterKey: Buffer): string {
  return wrapKey(randomBytes(32), secretAad(libraryId), masterKey);
}

export function unwrapWebhookSecret(
  library: Pick<LibraryRow, "id" | "webhook_secret_wrapped">,
  masterKey: Buffer,
): string | null {
  if (!library.webhook_secret_wrapped) return null;
  const secret = unwrapKey(library.webhook_secret_wrapped, secretAad(library.id), masterKey);
  return SECRET_PREFIX + secret.toString("base64");
}

/** The headers of https://www.standardwebhooks.com, so receivers can verify with its libraries. */
export function signWebhook(params: {
  id: string;
  secret: string;
  body: string;
  now?: Date;
}): Record<string, string> {
  const timestamp = String(Math.floor((params.now ?? new Date()).getTime() / 1000));
  const key = Buffer.from(params.secret.slice(SECRET_PREFIX.length), "base64");
  const signature = createHmac("sha256", key)
    .update(`${params.id}.${timestamp}.${params.body}`)
    .digest("base64");
  return {
    "webhook-id": params.id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature}`,
  };
}

/**
 * Records that something happened to a video, and queues its delivery. Pass the transaction that
 * makes the change: receivers then hear about it if, and only if, it happened. Does nothing when
 * the library has no webhook.
 */
export async function announceVideoEvent(
  tx: QueryExecutor,
  boss: JobSender,
  event: WebhookEvent,
  { videoId, version }: { videoId: string; version?: number | undefined },
): Promise<void> {
  const deliveryId = uuidv7();
  const res = await tx.query<Pick<WebhookDeliveryRow, "id">>(
    `INSERT INTO webhook_deliveries
       (id, library_id, video_id, webhook_id, event, target_url, payload, expires_at)
     SELECT $1::uuid, l.id, v.id, 'msg_' || $1::uuid, $3::text, l.webhook_url,
       jsonb_build_object(
         'type', $3::text,
         'timestamp', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'data', jsonb_build_object(
           'library', l.slug,
           'video', jsonb_build_object(
             'id', v.id,
             'externalId', v.external_id,
             'title', v.title,
             'status', v.status,
             'version', ver.version,
             'durationSeconds', COALESCE(ver.duration_seconds, v.duration_seconds),
             'error', CASE WHEN COALESCE(ver.error_code, v.error_code) IS NOT NULL THEN
               jsonb_build_object(
                 'code', COALESCE(ver.error_code, v.error_code),
                 'message', COALESCE(ver.error_message, v.error_message)) END))),
       now() + make_interval(hours => $5::int)
     FROM videos v
     JOIN libraries l ON l.id = v.library_id
     LEFT JOIN video_versions ver ON ver.video_id = v.id AND ver.version = $4::int
     WHERE v.id = $2 AND l.webhook_url IS NOT NULL
     RETURNING id`,
    [deliveryId, videoId, event, version ?? null, WEBHOOK_RETRY_HOURS],
  );
  if (res.rows.length > 0) await enqueueJob(tx, boss, "webhook", { deliveryId, event });
}

export type StartedDelivery = WebhookDeliveryRow & Pick<LibraryRow, "webhook_secret_wrapped">;

/**
 * Counts an attempt and returns what to send, to the address the library has now. Returns null
 * when there is nothing left to do: it was delivered, 24 hours have passed or the webhook is off.
 */
export async function startDelivery(
  db: QueryExecutor,
  deliveryId: string,
): Promise<StartedDelivery | null> {
  const res = await db.query<StartedDelivery>(
    `UPDATE webhook_deliveries d SET
       attempt_count = d.attempt_count + 1,
       first_attempt_at = COALESCE(d.first_attempt_at, now()),
       last_attempt_at = now(),
       target_url = l.webhook_url,
       expires_at = CASE WHEN d.first_attempt_at IS NULL
         THEN now() + make_interval(hours => $2::int) ELSE d.expires_at END
     FROM libraries l
     WHERE d.id = $1 AND l.id = d.library_id AND l.webhook_url IS NOT NULL
       AND d.status IN ('pending', 'failed')
       AND (d.first_attempt_at IS NULL OR d.expires_at > now())
     RETURNING d.*, l.webhook_secret_wrapped`,
    [deliveryId, WEBHOOK_RETRY_HOURS],
  );
  if (res.rows[0]) return res.rows[0];
  await giveUpDelivery(db, deliveryId);
  return null;
}

export async function finishDelivery(
  db: QueryExecutor,
  deliveryId: string,
  outcome: { delivered: boolean; statusCode: number | null; error: string | null },
): Promise<void> {
  await db.query(
    `UPDATE webhook_deliveries SET
       status = CASE WHEN $2 THEN 'delivered' ELSE 'failed' END,
       delivered_at = CASE WHEN $2 THEN now() END,
       last_status_code = $3,
       last_error = $4
     WHERE id = $1`,
    [deliveryId, outcome.delivered, outcome.statusCode, outcome.error],
  );
}

export async function giveUpDelivery(db: QueryExecutor, deliveryId: string): Promise<void> {
  await db.query(
    `UPDATE webhook_deliveries SET status = 'exhausted'
     WHERE id = $1 AND status IN ('pending', 'failed')`,
    [deliveryId],
  );
}

/** The newest deliveries of a library. */
export async function listDeliveries(
  db: QueryExecutor,
  libraryId: string,
  limit: number,
): Promise<WebhookDeliveryRow[]> {
  const res = await db.query<WebhookDeliveryRow>(
    `SELECT * FROM webhook_deliveries WHERE library_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [libraryId, limit],
  );
  return res.rows;
}
