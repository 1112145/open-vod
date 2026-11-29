import { WebhookJobDataSchema } from "@open-vod/core";
import type { JobHandler } from "./context.js";

export const handleWebhookJob: JobHandler = async (job) => {
  const data = WebhookJobDataSchema.parse(job.data);
  if (!data.webhookUrl) {
    return { delivered: false, reason: "no_webhook_url_configured", event: data.event };
  }

  const response = await fetch(data.webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      event: data.event,
      videoId: data.videoId,
      libraryId: data.libraryId,
      data: data.payload,
    }),
    signal: job.signal,
  });

  if (!response.ok) {
    throw new Error(`Webhook delivery failed with HTTP ${response.status}`);
  }

  return { delivered: true, status: response.status, event: data.event };
};
