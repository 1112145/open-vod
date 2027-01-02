import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { inviteUser, type Role, type UserSessionRow } from "@open-vod/core";
import {
  addUser,
  clientFor,
  ensureInstance,
  isSignedIn,
  openDashboard,
  signIn,
} from "../../support/accounts.js";
import type { HttpSession } from "../../support/http-session.js";
import type { ProviderPerson, Tampering } from "../../support/oidc-provider.js";
import { completeProviderSignIn, configureProvider } from "../../support/providers.js";
import type { OpenVodWorld } from "../world.js";

interface ProviderWorld extends OpenVodWorld {
  outcome: { session: HttpSession; error: string | null };
  accountId: string;
  /** Who had an account before the latest sign-in. */
  usersBefore: Awaited<ReturnType<typeof users>>;
}

const dana: ProviderPerson = { sub: "u-123", email: "dana@example.com", email_verified: true };

async function signInThrough(world: ProviderWorld, name: string, person: ProviderPerson) {
  await ensureInstance(world);
  world.usersBefore = await users(world);
  world.provider!.person = person;
  world.outcome = await completeProviderSignIn(world, name);
}

async function users(world: ProviderWorld) {
  const res = await world
    .getPool()
    .query<{ id: string; email: string; role: Role; role_managed_by: string | null }>(
      "SELECT id, email, role, role_managed_by FROM users ORDER BY created_at",
    );
  return res.rows;
}

Given(
  "a provider {string} with the driver {string} and the issuer {string}",
  async function (this: ProviderWorld, name: string, driver: string, _issuer: string) {
    // The issuer is a placeholder; the provider of the scenario listens on this computer.
    assert.equal(driver, "openid");
    await configureProvider(this, name);
  },
);

Given(
  "a provider {string} with the driver {string}",
  async function (this: ProviderWorld, name: string, driver: string) {
    assert.equal(driver, "openid");
    await configureProvider(this, name);
  },
);

When("someone opens the sign-in page", async function (this: ProviderWorld) {
  await ensureInstance(this);
  await addUser(this, "owner@example.com", "owner");
  await openDashboard(this, { path: "/sign-in" });
});

Then(
  "they see the buttons {string} and {string}",
  async function (this: ProviderWorld, first: string, second: string) {
    for (const name of [first, second]) await this.page!.getByRole("link", { name }).waitFor();
  },
);

Then("they see the email and password form", async function (this: ProviderWorld) {
  await this.page!.getByLabel("Email").waitFor();
  await this.page!.getByLabel("Password").waitFor();
});

Given("AUTH_DISABLE_DEFAULT is {string}", function (this: ProviderWorld, value: string) {
  this.apiEnvOverrides.AUTH_DISABLE_DEFAULT = value;
});

Then(
  "they only see the buttons {string} and {string}",
  async function (this: ProviderWorld, first: string, second: string) {
    await this.page!.getByRole("link", { name: first }).waitFor();
    // The buttons for the language, which are always there, are the only ones with a pressed state.
    const choices = this.page!.locator("main a, main button:not([aria-pressed]), a[href*=providers]");
    assert.deepEqual(await choices.allInnerTexts(), [first, second]);
    assert.equal(await this.page!.locator("input").count(), 0);
  },
);

Then(
  "a sign-in with an email and a password through the API is refused",
  async function (this: ProviderWorld) {
    await assert.rejects(signIn(this, "owner@example.com"), {
      status: 403,
      code: "provider_disabled",
    });
  },
);

When(
  "{string} signs in through {string}",
  async function (this: ProviderWorld, email: string, name: string) {
    await ensureInstance(this);
    await addUser(this, "owner@example.com", "owner");
    await inviteUser(this.getPool(), { email, role: "editor" });
    await signInThrough(this, name, { ...dana, email });
    assert.equal(this.outcome.error, null);
  },
);

Then(
  "the authorization request carries a PKCE code challenge, a state and a nonce",
  function (this: ProviderWorld) {
    const [request] = this.provider!.authorizations;
    assert.equal(request!.get("code_challenge_method"), "S256");
    for (const name of ["code_challenge", "state", "nonce"]) {
      assert.ok((request!.get(name)?.length ?? 0) >= 32, name);
    }
    assert.ok(this.provider!.tokenRequests[0]!.get("code_verifier"));
  },
);

Then(
  "the ID token's signature, issuer, audience and nonce are checked before a session starts",
  async function (this: ProviderWorld) {
    for (const tampering of ["signature", "issuer", "audience", "nonce"] satisfies Tampering[]) {
      this.provider!.tampering = tampering;
      const { session, error } = await completeProviderSignIn(this, "company");
      assert.equal(error, "sign_in_failed", tampering);
      assert.equal(await isSignedIn(this, session), false, tampering);
    }
  },
);

Then(
  "the session that starts is the same kind as after a local sign-in",
  async function (this: ProviderWorld) {
    const local = await signIn(this, "owner@example.com");
    const cookieAttributes = (session: HttpSession): string =>
      session.setCookies
        .findLast((cookie) => cookie.startsWith("ovod_session="))!
        .replace(/^[^;]+/, "")
        .replace(/Max-Age=\d+/, "Max-Age")
        .replace(/Expires=[^;]+/, "Expires");
    assert.equal(cookieAttributes(this.outcome.session), cookieAttributes(local));

    const { rows } = await this.getPool().query<UserSessionRow>(
      "SELECT * FROM user_sessions ORDER BY created_at",
    );
    assert.deepEqual(rows.map((row) => row.provider), ["company", "local"]);
    const lifetime = (row: UserSessionRow): number =>
      Math.round((row.expires_at.getTime() - row.created_at.getTime()) / 1000);
    assert.equal(lifetime(rows[0]!), lifetime(rows[1]!));
  },
);

Given(
  "the provider {string} maps the group {string} to {string} and {string} to {string}",
  async function (this: ProviderWorld, name: string, g1: string, r1: string, g2: string, r2: string) {
    await configureProvider(this, name, { ROLE_MAPPING: JSON.stringify({ [g1]: r1, [g2]: r2 }) });
  },
);

Given(
  "the provider {string} maps the group {string} to {string}",
  async function (this: ProviderWorld, name: string, group: string, role: string) {
    await configureProvider(this, name, { ROLE_MAPPING: JSON.stringify({ [group]: role }) });
  },
);

Given("no account exists yet for the person signing in", async function (this: ProviderWorld) {
  await ensureInstance(this);
  assert.deepEqual(await users(this), []);
});

When(
  "a person whose groups claim holds {string} signs in through {string}",
  async function (this: ProviderWorld, groups: string, name: string) {
    await signInThrough(this, name, { ...dana, groups: groups.split(", ") });
  },
);

Then(
  /^an account with the role "([^"]+)" is created(?: and linked| for them)?$/,
  async function (this: ProviderWorld, role: Role) {
    assert.equal(this.outcome.error, null);
    const [user, ...others] = await users(this);
    assert.deepEqual([user?.email, user?.role, others.length], [dana.email, role, 0]);
    assert.equal(await isSignedIn(this, this.outcome.session), true);
    const { rows } = await this.getPool().query(
      "SELECT provider, subject FROM user_identities WHERE user_id = $1",
      [user!.id],
    );
    assert.deepEqual(rows, [{ provider: "company", subject: dana.sub }]);
  },
);

Then(
  "the sign-in is refused with error {string}",
  async function (this: ProviderWorld, code: string) {
    assert.equal(this.outcome.error, code);
    assert.equal(await isSignedIn(this, this.outcome.session), false);
    assert.deepEqual(await users(this), this.usersBefore);
  },
);

Given("the provider {string} has no role mapping", async function (this: ProviderWorld, name: string) {
  await configureProvider(this, name);
});

Given(
  "it allows public registration with the default role {string}",
  async function (this: ProviderWorld, role: string) {
    await configureProvider(this, "company", {
      ALLOW_PUBLIC_REGISTRATION: "true",
      DEFAULT_ROLE: role,
    });
  },
);

Then(
  "the dashboard tells them to ask an owner for a role in a library",
  async function (this: ProviderWorld) {
    const page = await openDashboard(this, { session: this.outcome.session });
    await page.getByText("You have no access to a library yet").waitFor();
    assert.equal(new URL(page.url()).pathname, "/account");
  },
);

When(
  "a person signs in through {string} for the first time",
  async function (this: ProviderWorld, name: string) {
    await signInThrough(this, name, dana);
  },
);

Given(
  "the provider {string} has no role mapping and does not allow public registration",
  async function (this: ProviderWorld, name: string) {
    await configureProvider(this, name, { ALLOW_PUBLIC_REGISTRATION: "false" });
  },
);

Given(
  "an owner invited {string} as an {string}",
  async function (this: ProviderWorld, email: string, role: Role) {
    await ensureInstance(this);
    await inviteUser(this.getPool(), { email, role });
  },
);

When(
  "{string} signs in through {string} with email_verified {string}",
  async function (this: ProviderWorld, email: string, name: string, verified: string) {
    await signInThrough(this, name, { ...dana, email, email_verified: verified === "true" });
  },
);

Given(
  "the account of {string} is linked to the subject {string} at {string}",
  async function (this: ProviderWorld, email: string, sub: string, name: string) {
    await ensureInstance(this);
    await inviteUser(this.getPool(), { email, role: "editor" });
    await signInThrough(this, name, { sub, email, email_verified: true });
    assert.equal(this.outcome.error, null);
    this.accountId = (await users(this))[0]!.id;
  },
);

Given(
  "{string} has an account with a password",
  async function (this: ProviderWorld, email: string) {
    await ensureInstance(this);
    await addUser(this, email, "editor");
    this.accountId = (await users(this))[0]!.id;
  },
);

Given(
  /^"([^"]+)" has an account through "([^"]+)", which (verified|did not verify) the address( later on)?$/,
  async function (
    this: ProviderWorld,
    email: string,
    name: string,
    verified: string,
    later: string | null,
  ) {
    await configureProvider(this, name, { ALLOW_PUBLIC_REGISTRATION: "true" });
    const isVerified = verified === "verified";
    for (const email_verified of later ? [false, isVerified] : [isVerified]) {
      await signInThrough(this, name, { ...dana, email, email_verified });
      assert.equal(this.outcome.error, null);
    }
    this.accountId = (await users(this))[0]!.id;
  },
);

When(
  "the provider reports the email {string} for the subject {string}",
  async function (this: ProviderWorld, email: string, sub: string) {
    await signInThrough(this, "company", { sub, email, email_verified: true });
  },
);

Then("they sign in to the same account", async function (this: ProviderWorld) {
  const { id } = await clientFor(this, this.outcome.session).auth.session();
  assert.equal(id, this.accountId);
});

Then("no second account is created", async function (this: ProviderWorld) {
  assert.equal((await users(this)).length, 1);
});

Given("the provider {string} has a role mapping", async function (this: ProviderWorld, name: string) {
  await configureProvider(this, name, {
    ROLE_MAPPING: JSON.stringify({ "vod-admins": "owner", "vod-editors": "editor" }),
  });
});

Given(
  "{string} is an {string} through the group {string}",
  async function (this: ProviderWorld, email: string, role: Role, group: string) {
    await ensureInstance(this);
    await addUser(this, "owner@example.com", "owner");
    await signInThrough(this, "company", { ...dana, email, groups: [group] });
    assert.equal((await users(this)).find((user) => user.email === email)?.role, role);
  },
);

When(
  "{string} leaves {string}, joins {string} and signs in again",
  async function (this: ProviderWorld, email: string, _old: string, group: string) {
    await signInThrough(this, "company", { ...dana, email, groups: [group] });
  },
);

Then("their role is {string}", async function (this: ProviderWorld, role: Role) {
  assert.equal((await clientFor(this, this.outcome.session).auth.session()).role, role);
});

Then(
  "the dashboard shows the role as managed by {string} and does not let an owner change it",
  async function (this: ProviderWorld, provider: string) {
    const session = await signIn(this, "owner@example.com");
    const page = await openDashboard(this, { session, path: "/users" });
    const row = page.getByTestId("user-row").filter({ hasText: dana.email! });
    await row.getByText(`managed by ${provider}`).waitFor();
    assert.equal(await row.getByRole("button", { name: /Change the role/ }).count(), 0);

    const user = (await users(this)).find((item) => item.email === dana.email)!;
    await assert.rejects(clientFor(this, session).users.update(user.id, { role: "owner" }), {
      code: "role_managed_by_provider",
    });
  },
);

Given("the instance has no users", async function (this: ProviderWorld) {
  await ensureInstance(this);
  assert.deepEqual(await users(this), []);
});

When(
  "a member of {string} signs in through {string}",
  async function (this: ProviderWorld, group: string, name: string) {
    await signInThrough(this, name, { ...dana, groups: [group] });
  },
);

Then("they become the first owner, with no CLI step", async function (this: ProviderWorld) {
  assert.deepEqual(
    (await users(this)).map((user) => [user.email, user.role, user.role_managed_by]),
    [[dana.email, "owner", "company"]],
  );
  const me = clientFor(this, this.outcome.session);
  assert.equal((await me.users.list()).users.length, 1);
});
