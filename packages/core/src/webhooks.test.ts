import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createWebhookSecret, signWebhook, unwrapWebhookSecret } from "./webhooks.js";

describe("webhook secrets and signatures", () => {
  it("signs like the example of the Standard Webhooks specification", () => {
    // From https://github.com/standard-webhooks/standard-webhooks, "Signature scheme".
    const headers = signWebhook({
      id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
      secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      body: '{"test": 2432232314}',
      now: new Date(1_614_265_330_000),
    });
    expect(headers).toEqual({
      "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
      "webhook-timestamp": "1614265330",
      "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    });
  });

  it("ties an encrypted secret to its library", () => {
    const masterKey = randomBytes(32);
    const webhook_secret_wrapped = createWebhookSecret("library-1", masterKey);
    expect(unwrapWebhookSecret({ id: "library-1", webhook_secret_wrapped }, masterKey)).toMatch(
      /^whsec_[A-Za-z0-9+/]{43}=$/,
    );
    expect(() =>
      unwrapWebhookSecret({ id: "library-2", webhook_secret_wrapped }, masterKey),
    ).toThrow();
  });
});
