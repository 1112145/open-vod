import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DataTable, Given, Then, When } from "@cucumber/cucumber";
import {
  announceVideoEvent,
  createWebhookSecret,
  parseMasterKey,
  unwrapWebhookSecret,
  uuidv7,
  type WebhookDeliveryRow,
  type WebhookEvent,
} from "@open-vod/core";
import type { WebhookEvent as WebhookBody } from "@open-vod/sdk";
import { clientFor, ensureInstance, openDashboard, signInAs } from "../../support/accounts.js";
import { makeClip } from "../../support/media.js";
import { TEST_MASTER_KEY } from "../../support/stack.js";
import { uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import {
  type ReceivedWebhook,
  startWebhookReceiver,
  type WebhookReceiver,
} from "../../support/webhook-receiver.js";
import type { OpenVodWorld } from "../world.js";

interface WebhookWorld extends OpenVodWorld {
  receiver: WebhookReceiver;
}

const masterKey = parseMasterKey(TEST_MASTER_KEY);

const bodyOf = (request: ReceivedWebhook): WebhookBody => JSON.parse(request.body) as WebhookBody;

async function setWebhookUrl(world: WebhookWorld, url: string): Promise<void> {
  const { row } = world.library;
  const res = await world.getPool().query(
    `UPDATE libraries SET webhook_url = $2,
       webhook_secret_wrapped = COALESCE(webhook_secret_wrapped, $3)
     WHERE id = $1 RETURNING *`,
    [row.id, url, createWebhookSecret(row.id, masterKey)],
  );
  world.library.row = res.rows[0];
}

const waitForRequests = (world: WebhookWorld, count: number): Promise<true> =>
  waitFor(`${count} webhooks`, async () => world.receiver.requests.length >= count, {
    timeoutMs: 20_000,
    everyMs: 100,
  });

async function readDelivery(world: WebhookWorld): Promise<WebhookDeliveryRow> {
  const res = await world.getPool().query<WebhookDeliveryRow>(
    "SELECT * FROM webhook_deliveries WHERE library_id = $1 ORDER BY created_at DESC LIMIT 1",
    [world.library.row.id],
  );
  return res.rows[0]!;
}

/** Announces an event of a new video, the way every change of a video does. */
async function announce(world: WebhookWorld, event: string): Promise<void> {
  const videoId = uuidv7();
  const pool = world.getPool();
  await pool.query("INSERT INTO videos (id, library_id, title) VALUES ($1, $2, 'Lesson 1')", [
    videoId,
    world.library.row.id,
  ]);
  await announceVideoEvent(pool, await world.getBoss(), event as WebhookEvent, { videoId });
}

interface QueuedJob {
  id: string;
  state: string;
  delay: number;
}

/** The queued retry of the delivery, and how many seconds after the failure it is due. */
async function findRetry(world: WebhookWorld, attempts: number): Promise<QueuedJob> {
  const { id } = await readDelivery(world);
  return waitFor("the next attempt to be planned", async () => {
    const res = await world.getPool().query<QueuedJob>(
      `SELECT j.id, j.state::text, extract(epoch FROM j.start_after - d.last_attempt_at)::float AS delay
       FROM pgboss.job j JOIN webhook_deliveries d ON d.id = (j.data->>'deliveryId')::uuid
       WHERE j.name = 'webhook' AND d.id = $1 AND d.attempt_count = $2 AND j.state = 'retry'`,
      [id, attempts],
    );
    return res.rows[0];
  });
}

/** Lets the time until the next attempt pass. */
async function skipDelay(world: WebhookWorld, job: QueuedJob): Promise<void> {
  await world.getPool().query(
    "UPDATE pgboss.job SET start_after = now() WHERE name = 'webhook' AND id = $1",
    [job.id],
  );
}

Given(
  "library {string} has a webhook URL and a webhook secret",
  async function (this: WebhookWorld, name: string) {
    await this.useLibrary(name);
    this.receiver = await startWebhookReceiver();
    this.cleanups.push(() => this.receiver.close());
    await setWebhookUrl(this, this.receiver.url);
  },
);

Given(
  "the webhook URL of library {string} is {string}",
  async function (this: WebhookWorld, name: string, url: string) {
    await this.useLibrary(name);
    await setWebhookUrl(this, url);
  },
);

Given("the webhook URL answers with status {int}", function (this: WebhookWorld, status: number) {
  this.receiver.status = status;
});

const smallClip = (): Promise<string> =>
  makeClip({ width: 320, height: 180, seconds: 2, fps: 10 });

When(
  /^a video of library "([^"]+)" (is created|finishes uploading|starts processing|becomes ready|fails|is deleted)$/,
  { timeout: 120_000 },
  async function (this: WebhookWorld, name: string, change: string) {
    await this.useLibrary(name);
    if (change === "is created" || change === "is deleted") {
      const { id } = await this.client.videos.create({ title: "Lesson 1", externalId: "lesson-1" });
      this.currentVideoId = id;
      if (change === "is deleted") await this.client.videos.remove(id);
      return;
    }
    let path = "";
    if (change === "fails") {
      path = join(tmpdir(), `open-vod-notes-${uuidv7()}.mp4`);
      await writeFile(path, "These are notes, not a video.\n".repeat(100));
    } else {
      path = await smallClip();
    }
    this.currentVideoId = await uploadVideo(this, path, { title: "Lesson 1" });
    await waitForVersion(this, this.currentVideoId, change === "fails" ? "failed" : "ready");
  },
);

Then("a {string} webhook is delivered", async function (this: WebhookWorld, event: string) {
  const body = await waitFor(`a ${event} webhook`, async () =>
    this.receiver.requests.map(bodyOf).find(({ type }) => type === event),
  );
  assert.ok(Math.abs(Date.now() - Date.parse(body.timestamp)) < 60_000);
  assert.equal(body.data.library, this.library.row.slug);
  const { video } = body.data;
  assert.equal(video.id, this.currentVideoId);
  assert.equal(video.title, "Lesson 1");
  assert.equal(video.status, event.replace("video.", ""));
  assert.equal(video.error !== null, event === "video.failed");
  if (event === "video.created") assert.equal(video.externalId, "lesson-1");
  if (event === "video.ready") {
    assert.equal(video.version, 1);
    assert.ok(Math.abs(video.durationSeconds! - 2) < 0.5);
  }
});

Then(
  "exactly these webhooks are delivered:",
  async function (this: WebhookWorld, table: DataTable) {
    const expected = table.raw().flat();
    await waitForRequests(this, expected.length);
    const pending = await this.getPool().query(
      "SELECT 1 FROM webhook_deliveries WHERE library_id = $1",
      [this.library.row.id],
    );
    assert.equal(pending.rowCount, expected.length);
    // They may overtake each other on the way. Their timestamps tell the order.
    const inOrder = this.receiver.requests
      .map(bodyOf)
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    assert.deepEqual(inOrder.map(({ type }) => type), expected);
  },
);

When("a {string} webhook is sent", async function (this: WebhookWorld, event: string) {
  await announce(this, event);
});

Then(
  "the request has {string}, {string} and {string} headers",
  async function (this: WebhookWorld, id: string, timestamp: string, signature: string) {
    await waitForRequests(this, 1);
    for (const name of [id, timestamp, signature]) {
      assert.ok(this.receiver.requests[0]!.headers[name], name);
    }
  },
);

Then("the signature verifies with the webhook secret", function (this: WebhookWorld) {
  // Written out as in the specification, and not with the code that signs.
  const { headers, body } = this.receiver.requests[0]!;
  const secret = unwrapWebhookSecret(this.library.row, masterKey)!;
  const expected = createHmac("sha256", Buffer.from(secret.replace("whsec_", ""), "base64"))
    .update(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`)
    .digest("base64");
  assert.equal(headers["webhook-signature"], `v1,${expected}`);
  assert.ok(Math.abs(Date.now() / 1000 - Number(headers["webhook-timestamp"])) < 60);
});

Then("the delivery is retried with an increasing delay", async function (this: WebhookWorld) {
  let previous = 0;
  for (const attempts of [1, 2, 3]) {
    await waitForRequests(this, attempts);
    const retry = await findRetry(this, attempts);
    assert.ok(retry.delay > previous, `${retry.delay} s after ${previous} s`);
    previous = retry.delay;
    if (attempts < 3) await skipDelay(this, retry);
  }
});

Then("retries stop 24 hours after the first attempt", async function (this: WebhookWorld) {
  const delivery = await readDelivery(this);
  assert.equal(delivery.expires_at.getTime() - delivery.first_attempt_at!.getTime(), 86_400_000);
  await this.getPool().query(
    `UPDATE webhook_deliveries SET first_attempt_at = first_attempt_at - interval '24 hours',
       expires_at = expires_at - interval '24 hours' WHERE id = $1`,
    [delivery.id],
  );
  await skipDelay(this, await findRetry(this, 3));
  await waitFor("the delivery to be given up", async () =>
    (await readDelivery(this)).status === "exhausted",
  );
  const jobs = await this.getPool().query(
    `SELECT 1 FROM pgboss.job WHERE name = 'webhook' AND data->>'deliveryId' = $1
       AND state IN ('created', 'retry')`,
    [delivery.id],
  );
  assert.equal(jobs.rowCount, 0);
  assert.equal(this.receiver.requests.length, 3);
});

Given("the first delivery of a webhook failed", async function (this: WebhookWorld) {
  this.receiver.status = 503;
  await announce(this, "video.ready");
  await waitForRequests(this, 1);
  await findRetry(this, 1);
  this.receiver.status = 204;
});

When("the delivery is retried", async function (this: WebhookWorld) {
  await skipDelay(this, await findRetry(this, 1));
  await waitForRequests(this, 2);
  await waitFor("the delivery to be recorded", async () =>
    (await readDelivery(this)).status === "delivered",
  );
});

Then(
  "the {string} header is the same as in the first attempt",
  function (this: WebhookWorld, name: string) {
    const [first, second] = this.receiver.requests;
    assert.ok(first!.headers[name]);
    assert.equal(second!.headers[name], first!.headers[name]);
    assert.equal(second!.body, first!.body);
  },
);

Then("the delivery fails because the address is private", async function (this: WebhookWorld) {
  const delivery = await waitFor("the delivery to fail", async () => {
    const row = await readDelivery(this);
    return row.status === "failed" && row;
  });
  assert.match(delivery.last_error!, /ALLOWED_PRIVATE_HOSTS/);
  assert.equal(delivery.last_status_code, null);
});

// --- Dashboard ---

When(
  "an owner enters a webhook URL in the settings of library {string}",
  async function (this: WebhookWorld, name: string) {
    // An instance of its own, where nobody has signed in yet.
    await ensureInstance(this);
    const owner = await signInAs(this, "owner@example.com", "owner");
    const { slug } = await owner.libraries.create({ name });
    const session = this.sessions.get("owner@example.com")!;
    await clientFor(this, session, slug).videos.create({ title: "Before the webhook" });
    const page = await openDashboard(this, { session, path: `/libraries/${slug}/settings` });
    await page.getByLabel("Address", { exact: true }).fill("https://learn.example.com/hook?key=abc");
    await page.getByRole("button", { name: "Save webhook" }).click();
    await page.getByText("Webhook saved").waitFor();
    await clientFor(this, session, slug).videos.create({ title: "Lesson 1" });
  },
);

Then("the dashboard shows the webhook secret", async function (this: WebhookWorld) {
  await this.page!.getByRole("button", { name: "Show webhook secret" }).click();
  const secret = this.page!.getByLabel("Webhook secret", { exact: true });
  await secret.waitFor();
  assert.match(await secret.inputValue(), /^whsec_/);
});

Then("the dashboard lists the deliveries", async function (this: WebhookWorld) {
  await this.page!.reload();
  const deliveries = this.page!.getByTestId("webhook-delivery");
  await deliveries.first().waitFor();
  assert.deepEqual(await deliveries.count(), 1);
  assert.match((await deliveries.first().textContent())!, /video\.created/);
});

Then("an editor of the library cannot see the webhook", async function (this: WebhookWorld) {
  await signInAs(this, "editor@example.com", "editor");
  const editor = clientFor(this, this.sessions.get("editor@example.com")!, "training");
  await assert.rejects(editor.library.webhook(), { status: 403 });
  await assert.rejects(editor.library.webhookSecret(), { status: 403 });
  await assert.rejects(editor.library.setWebhook({ url: null }), { status: 403 });
  // The key in the address is not for everybody who can read the audit log.
  const owner = clientFor(this, this.sessions.get("owner@example.com")!);
  const { entries } = await owner.auditLog.list({ action: "webhook_changed" });
  assert.deepEqual(entries[0]!.details, {
    url: { from: null, to: "https://learn.example.com" },
  });
});
