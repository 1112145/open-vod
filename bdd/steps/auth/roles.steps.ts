import assert from "node:assert/strict";
import { Before, Given, Then, When } from "@cucumber/cucumber";
import { findUserByEmail, type Role } from "@open-vod/core";
import type { OpenVodClient } from "@open-vod/sdk";
import {
  addUser,
  clientFor,
  ensureInstance,
  isSignedIn,
  signInAs,
  useDefaultLibrary,
} from "../../support/accounts.js";
import { HttpSession } from "../../support/http-session.js";
import { completeProviderSignIn, configureProvider } from "../../support/providers.js";
import type { OpenVodWorld } from "../world.js";

interface RolesWorld extends OpenVodWorld {
  /** Scenarios about accounts get an instance of their own, because they count users. */
  hasOwnInstance: boolean;
  me: OpenVodClient;
  myEmail: string;
  inviteLink: string;
  invited: { email: string; role: Role };
}

Before({ tags: "@auth" }, function (this: RolesWorld) {
  this.hasOwnInstance = true;
});

Given("I am signed in as an {string}", async function (this: RolesWorld, role: Role) {
  if (this.hasOwnInstance) {
    // The provider is there for people who are invited and prefer it to a password.
    await configureProvider(this, "company");
    await ensureInstance(this);
  }
  this.myEmail = this.hasOwnInstance ? `${role}@example.com` : `${role}-${Date.now()}@example.com`;
  this.me = await signInAs(this, this.myEmail, role);
  if (!this.hasOwnInstance) await useDefaultLibrary(this);
});

const ACTIONS: Record<string, (client: OpenVodClient) => Promise<unknown>> = {
  "upload a video": async (client) => {
    const { id } = await client.videos.create({ title: "Mine" });
    await client.uploads.open(id, { filename: "a.mp4", fileSize: 1000 });
  },
  "rename, move or delete a video": async (client) => {
    const { id } = await client.videos.create({ title: "Mine" });
    const collection = await client.collections.create({ name: "Course" });
    await client.videos.update(id, { title: "Renamed", collectionId: collection.id });
    await client.videos.remove(id);
  },
  "create a collection": (client) => client.collections.create({ name: "Course" }),
  "create an API key": (client) => client.apiKeys.create({ name: "LMS", scope: "full" }),
  "change the allowed origins of the library": (client) =>
    client.library.update({ allowedOrigins: ["https://learn.example.com"] }),
  "read the embed secret": (client) => client.library.embedSecrets(),
  "add a user": (client) => client.users.invite({ email: "new@example.com", role: "editor" }),
};

When(/^I try to (.+)$/, async function (this: RolesWorld, action: string) {
  await this.attempt(() => ACTIONS[action]!(this.me));
});

Then("the action is allowed", function (this: RolesWorld) {
  assert.equal(this.lastError, undefined);
});

Then("the action is refused", function (this: RolesWorld) {
  assert.deepEqual([this.lastError?.status, this.lastError?.code], [403, "forbidden"]);
});

When(
  "I add the user {string} with the role {string}",
  async function (this: RolesWorld, email: string, role: Role) {
    this.invited = { email, role };
    this.inviteLink = (await this.me.users.invite(this.invited)).link;
  },
);

Then("I get an invitation link to copy", function (this: RolesWorld) {
  assert.ok(this.inviteLink.startsWith(`${this.dashboardUrl}/accept-invitation#`), this.inviteLink);
});

const tokenOf = (link: string): string => link.split("#")[1]!;
const visitor = (world: RolesWorld): OpenVodClient =>
  clientFor(world, new HttpSession(world.dashboardUrl));

Then("the link works once and expires after 48 hours", async function (this: RolesWorld) {
  const { expiresAt } = await visitor(this).auth.inspectLink({ token: tokenOf(this.inviteLink) });
  assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 48 * 3_600_000) < 60_000);

  const accept = { token: tokenOf(this.inviteLink), password: "a good long password" };
  const { user } = await visitor(this).auth.acceptInvitation(accept);
  assert.deepEqual([user?.email, user?.role], [this.invited.email, this.invited.role]);
  await assert.rejects(visitor(this).auth.acceptInvitation(accept), { code: "invalid_link" });

  await this.me.users.remove(user!.id);
  this.inviteLink = (await this.me.users.invite(this.invited)).link;
  await this.getPool().query("UPDATE invitations SET expires_at = expires_at - interval '48 hours'");
  await assert.rejects(visitor(this).auth.inspectLink({ token: tokenOf(this.inviteLink) }), { code: "invalid_link" });
});

Then(
  "{string} either sets a password through the link or signs in through a provider with that verified email",
  async function (this: RolesWorld, email: string) {
    const roleAfter = async (): Promise<string | undefined> => {
      const user = await findUserByEmail(this.getPool(), email);
      if (user) await this.me.users.remove(user.id);
      return user?.role;
    };
    const { link } = await this.me.users.invite(this.invited);
    await visitor(this).auth.acceptInvitation({ token: tokenOf(link), password: "another password" });
    assert.equal(await roleAfter(), this.invited.role);

    await this.me.users.invite(this.invited);
    this.provider!.person = { sub: "u-9", email, email_verified: true };
    await completeProviderSignIn(this, "company");
    assert.equal(await roleAfter(), this.invited.role);
  },
);

Given("{string} is the only owner", async function (this: RolesWorld, email: string) {
  await ensureInstance(this);
  this.me = await signInAs(this, email, "owner");
  await addUser(this, "editor@example.com", "editor");
});

When(
  "they try to remove their account or change their role to {string}",
  async function (this: RolesWorld, role: Role) {
    const { id } = await this.me.auth.session();
    await this.attempt(() => this.me.users.remove(id));
    assert.equal(this.lastError?.code, "last_owner");
    await this.attempt(() => this.me.users.update(id, { role }));
  },
);

Then("the change is refused with error {string}", function (this: RolesWorld, code: string) {
  assert.equal(this.lastError?.code, code);
});

When("an owner removes {string}", async function (this: RolesWorld, email: string) {
  const owner = await signInAs(this, "owner@example.com", "owner");
  const user = await findUserByEmail(this.getPool(), email);
  await owner.users.remove(user!.id);
});

Then(
  "all sessions of {string} are revoked at once",
  async function (this: RolesWorld, email: string) {
    assert.equal(await isSignedIn(this, this.sessions.get(email)!), false);
  },
);
