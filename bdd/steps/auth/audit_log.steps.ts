import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import type { AuditAction, AuditEntry, OpenVodClient } from "@open-vod/sdk";
import { clientFor, ensureInstance, openDashboard, signIn, signInAs } from "../../support/accounts.js";
import { HttpSession } from "../../support/http-session.js";
import type { OpenVodWorld } from "../world.js";

interface AuditWorld extends OpenVodWorld {
  me: OpenVodClient;
  owner: OpenVodClient;
  since: number;
  expected: { action: AuditAction; actor: string; target?: string; details?: object }[];
}

const OWNER = "owner@example.com";

const ACTIONS: Record<string, (world: AuditWorld) => Promise<AuditWorld["expected"]>> = {
  "a user signs in": async (world) => {
    await signIn(world, OWNER);
    return [{ action: "signed_in", actor: OWNER, details: { provider: "local" } }];
  },
  "a sign-in fails": async (world) => {
    await assert.rejects(signIn(world, "stranger@example.com", "wrong"), {
      code: "invalid_credentials",
    });
    return [{ action: "sign_in_failed", actor: "stranger@example.com" }];
  },
  "an owner creates or revokes an API key": async ({ owner }) => {
    const { apiKey } = await owner.apiKeys.create({ name: "LMS", scope: "playback" });
    await owner.apiKeys.revoke(apiKey.id);
    return [
      { action: "api_key_created", actor: OWNER, target: "LMS", details: { scope: "playback" } },
      { action: "api_key_revoked", actor: OWNER, target: "LMS" },
    ];
  },
  "an owner changes library settings": async ({ owner }) => {
    await owner.library.update({ maxConcurrentSessions: 2 });
    // Saving the same again changes nothing, so it is not worth an entry.
    await owner.library.update({ maxConcurrentSessions: 2 });
    return [
      {
        action: "library_changed",
        actor: OWNER,
        details: { maxConcurrentSessions: { from: null, to: 2 } },
      },
    ];
  },
  "an owner adds or removes a user": async (world) => {
    const { link } = await world.owner.users.invite({ email: "new@example.com", role: "editor" });
    const visitor = clientFor(world, new HttpSession(world.dashboardUrl));
    const token = link.split("#")[1]!;
    const { user } = await visitor.auth.acceptInvitation({
      token,
      password: "a good long password",
    });
    await world.owner.users.remove(user!.id);
    return [
      { action: "user_invited", actor: OWNER, target: "new@example.com" },
      { action: "user_added", actor: "new@example.com", target: "new@example.com" },
      { action: "user_removed", actor: OWNER, target: "new@example.com" },
    ];
  },
  "a video is deleted": async ({ owner }) => {
    const { id } = await owner.videos.create({ title: "Lesson 1" });
    await owner.videos.remove(id);
    return [{ action: "video_deleted", actor: OWNER, target: "Lesson 1" }];
  },
};

When(
  new RegExp(`^(${Object.keys(ACTIONS).join("|")})$`),
  async function (this: AuditWorld, action: string) {
    await ensureInstance(this);
    this.owner = await signInAs(this, OWNER, "owner");
    this.since = Date.now();
    this.expected = await ACTIONS[action]!(this);
  },
);

Then(
  "the audit log records who did it, what they did, when and from which IP address",
  async function (this: AuditWorld) {
    for (const expected of this.expected) {
      const { entries } = await this.owner.auditLog.list({
        action: expected.action,
        person: expected.actor,
        from: new Date(this.since - 1000).toISOString(),
      });
      const matching = entries.filter(
        ({ target }) => expected.target === undefined || target?.name === expected.target,
      );
      // The owner's own sign-in at the start of the scenario may be there too.
      if (expected.action !== "signed_in") assert.equal(matching.length, 1, expected.action);
      const entry = matching[0] as AuditEntry;
      assert.equal(entry.actor.name, expected.actor);
      assert.ok(Math.abs(Date.parse(entry.createdAt) - Date.now()) < 60_000, entry.createdAt);
      assert.match(entry.ipAddress ?? "", /^[0-9a-f.:]+$/);
      for (const [name, value] of Object.entries(expected.details ?? {})) {
        assert.deepEqual(entry.details[name], value);
      }
    }
    const { action, actor } = this.expected[0]!;
    const page = await openDashboard(this, {
      session: this.sessions.get(OWNER)!,
      path: "/audit-log",
    });
    await page.getByLabel("Action").selectOption(action);
    await page.getByTestId("audit-entry").filter({ hasText: actor }).first().waitFor();
  },
);

When("I open the audit log", async function (this: AuditWorld) {
  await this.attempt(() => this.me.auditLog.list());
});

Then("access is refused", function (this: AuditWorld) {
  assert.deepEqual([this.lastError?.status, this.lastError?.code], [403, "forbidden"]);
});

When(
  "anyone tries to change or delete an audit entry through the API",
  async function (this: AuditWorld) {
    await ensureInstance(this);
    this.owner = await signInAs(this, OWNER, "owner");
  },
);

Then("the request is refused", async function (this: AuditWorld) {
  const before = await this.owner.auditLog.list();
  const session = this.sessions.get(OWNER)!;
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    const res = await session.fetch(
      `${this.dashboardUrl}/v1/audit-log/${before.entries[0]!.id}`,
      { method, headers: { origin: this.dashboardUrl } },
    );
    assert.equal(res.status, 405, method);
  }
  assert.deepEqual(await this.owner.auditLog.list(), before);
  await assert.rejects(this.getPool().query("UPDATE audit_log SET actor_name = 'someone else'"));
});
