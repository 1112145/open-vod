import {
  finishDelivery,
  parseMasterKey,
  requestOutbound,
  signWebhook,
  startDelivery,
  unwrapWebhookSecret,
  WebhookJobDataSchema,
} from "@open-vod/core";
import { ProcessingError } from "../errors.js";
import type { JobHandler } from "./context.js";

const TIMEOUT_MS = 15_000;

/** Sends one webhook. A failure is thrown, so the queue tries again later with a longer delay. */
export const handleWebhookJob: JobHandler = async (job, _attempt, { env, pool }) => {
  const { deliveryId } = WebhookJobDataSchema.parse(job.data);
  // Jobs of version 0.1 had no delivery, because webhooks could not be set up yet.
  const delivery = deliveryId ? await startDelivery(pool, deliveryId) : null;
  if (!delivery) return { delivered: false };

  const secret = unwrapWebhookSecret(
    { id: delivery.library_id, webhook_secret_wrapped: delivery.webhook_secret_wrapped },
    parseMasterKey(env.KEY_ENCRYPTION_KEY),
  );
  const body = JSON.stringify(delivery.payload);
  let statusCode: number | null = null;
  let error: string | null = null;
  try {
    const response = await requestOutbound(delivery.target_url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...signWebhook({ id: delivery.webhook_id, secret: secret!, body }),
      },
      body,
      allowedPrivateHosts: env.ALLOWED_PRIVATE_HOSTS,
      signal: AbortSignal.any([job.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    // Nobody reads the answer, so a large one must not cost anything.
    response.destroy();
    statusCode = response.statusCode!;
    if (statusCode < 200 || statusCode > 299) error = `The server answered with ${statusCode}`;
  } catch (cause) {
    const { name, message } = cause as Error;
    error = name === "AbortError" || name === "TimeoutError" ? "The server did not answer in time" : message;
  }
  await finishDelivery(pool, delivery.id, { delivered: error === null, statusCode, error });
  if (error !== null) throw new ProcessingError("webhook_failed", error);
  return { delivered: true, statusCode };
};
