import assert from "node:assert/strict";
import { Given, Then } from "@cucumber/cucumber";
import type { LibraryRole, LibraryRoles, OpenVodClient } from "@open-vod/sdk";
import { clientFor, ensureInstance, openDashboard, signInAs } from "../../support/accounts.js";
import type { HttpSession } from "../../support/http-session.js";
import { configureProvider } from "../../support/providers.js";
import type { OpenVodWorld } from "../world.js";

interface LibraryRolesWorld extends OpenVodWorld {
  email: string;
  memberSession: HttpSession;
  /** Of the last sign-in through a provider. */
  outcome: { session: HttpSession };
}

const slugOf = (name: string): string => name.toLowerCase();

async function giveRoles(
  world: LibraryRolesWorld,
  email: string,
  libraryRoles: LibraryRoles,
): Promise<void> {
  await ensureInstance(world);
  world.email = email;
  const owner = await signInAs(world, "owner@example.com", "owner");
  await owner.libraries.create({ name: "Training" });
  const member = await signInAs(world, email, "editor");
  await owner.users.update((await member.auth.session()).id, { role: "member", libraryRoles });
  world.memberSession = world.sessions.get(email)!;
}

const memberIn = (world: LibraryRolesWorld, library: string): OpenVodClient =>
  clientFor(world, world.memberSession, slugOf(library));

Given(
  "{string} is an editor of library {string} only",
  async function (this: LibraryRolesWorld, email: string, library: string) {
    await giveRoles(this, email, { [slugOf(library)]: "editor" });
  },
);

Given(
  "{string} is an owner of library {string} and an editor of library {string}",
  async function (this: LibraryRolesWorld, email: string, owned: string, edited: string) {
    await giveRoles(this, email, { [slugOf(owned)]: "owner", [slugOf(edited)]: "editor" });
  },
);

async function seesOnly(world: LibraryRolesWorld, name: string, role: LibraryRole): Promise<void> {
  // Without a name, requests work in the only library there is for them.
  const client = clientFor(world, world.memberSession);
  assert.deepEqual((await client.libraries.list()).map((library) => library.name), [name]);
  assert.equal((await client.library.get()).name, name);
  const user = await client.auth.session();
  assert.deepEqual([user.role, user.libraryRoles], ["member", { [slugOf(name)]: role }]);
}

Then("they only see library {string}", async function (this: LibraryRolesWorld, name: string) {
  await seesOnly(this, name, "editor");
  const page = await openDashboard(this, { session: this.memberSession });
  await page.waitForURL(`**/libraries/${slugOf(name)}/videos`);
  await page.getByRole("heading", { name: "Videos" }).waitFor();
  assert.equal(await page.getByLabel("Library").count(), 0);
  assert.equal(await page.getByRole("link", { name: "Settings" }).count(), 0);
});

Then(
  "the API hides library {string} from them",
  async function (this: LibraryRolesWorld, name: string) {
    const hidden = memberIn(this, name);
    await assert.rejects(hidden.videos.list(), { status: 404, code: "library_not_found" });
    await assert.rejects(hidden.videos.create({ title: "Mine" }), { code: "library_not_found" });
    await assert.rejects(hidden.library.get(), { code: "library_not_found" });
  },
);

Then(
  "they can change the settings of library {string}",
  async function (this: LibraryRolesWorld, name: string) {
    const client = memberIn(this, name);
    await client.library.update({ watermarkEnabled: true });
    await client.apiKeys.create({ name: "LMS", scope: "full" });
    const page = await openDashboard(this, {
      session: this.memberSession,
      path: `/libraries/${slugOf(name)}/settings`,
    });
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  },
);

Then("not those of library {string}", async function (this: LibraryRolesWorld, name: string) {
  const client = memberIn(this, name);
  await client.videos.create({ title: "Mine" });
  const refused = { status: 403, code: "forbidden" };
  await assert.rejects(client.library.update({ watermarkEnabled: true }), refused);
  await assert.rejects(client.library.embedSecrets(), refused);
  await assert.rejects(client.apiKeys.create({ name: "LMS", scope: "full" }), refused);
});

Then("they cannot manage users", async function (this: LibraryRolesWorld) {
  const client = clientFor(this, this.memberSession);
  const refused = { status: 403, code: "forbidden" };
  await assert.rejects(client.users.list(), refused);
  await assert.rejects(client.libraries.create({ name: "Mine" }), refused);
  await assert.rejects(client.auditLog.list(), refused);
});

Given(
  "the provider {string} maps the group {string} to {string} in library {string}",
  async function (
    this: LibraryRolesWorld,
    provider: string,
    group: string,
    role: LibraryRole,
    library: string,
  ) {
    await configureProvider(this, provider, {
      ROLE_MAPPING: JSON.stringify({ [group]: { library: slugOf(library), role } }),
    });
    await ensureInstance(this);
    const owner = await signInAs(this, "owner@example.com", "owner");
    await owner.libraries.create({ name: library });
  },
);

Then(
  "they are an editor of library {string} only",
  async function (this: LibraryRolesWorld, name: string) {
    this.memberSession = this.outcome.session;
    await seesOnly(this, name, "editor");
  },
);
