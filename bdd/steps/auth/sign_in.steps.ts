import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { findUserByEmail, hashToken, type UserSessionRow } from "@open-vod/core";
import { OpenVodError } from "@open-vod/sdk";
import {
  addUser,
  clientFor,
  ensureInstance,
  isSignedIn,
  openDashboard,
  PASSWORD,
  signIn,
  signInAs,
} from "../../support/accounts.js";
import type { OpenVodWorld } from "../world.js";

interface SignInWorld extends OpenVodWorld {
  email: string;
  otherSession: Awaited<ReturnType<typeof signIn>>;
}

Given("a fresh install with no users", async function (this: SignInWorld) {
  await ensureInstance(this);
});

When("someone opens the dashboard", async function (this: SignInWorld) {
  await openDashboard(this);
});

Then(
  "the dashboard explains the two ways to get the first owner: the CLI, or a provider's role mapping",
  async function (this: SignInWorld) {
    const text = await this.page!.getByTestId("first-owner").innerText();
    assert.match(text, /open-vod create-owner/);
    assert.match(text, /role mapping/i);
  },
);

Then("there is no web form to create the first account", async function (this: SignInWorld) {
  assert.equal(await this.page!.locator("form, input").count(), 0);
});

When(
  "the operator creates the owner {string} with the CLI",
  async function (this: SignInWorld, email: string) {
    const result = await this.runCli(["create-owner", email, "--password-stdin"], {
      input: `${PASSWORD}\n`,
    });
    assert.equal(result.code, 0, result.stderr);
  },
);

Then("{string} can sign in to the dashboard", async function (this: SignInWorld, email: string) {
  await submitSignIn(this, email, PASSWORD);
  await this.page!.getByRole("heading", { name: "Videos" }).waitFor();
});

async function submitSignIn(world: SignInWorld, email: string, password: string): Promise<void> {
  const page = await openDashboard(world);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

Given(
  "a user {string} with the password {string}",
  async function (this: SignInWorld, email: string, password: string) {
    assert.equal(password, PASSWORD);
    await ensureInstance(this);
    await addUser(this, email, "editor");
    this.email = email;
  },
);

Given("a user {string}", async function (this: SignInWorld, email: string) {
  await ensureInstance(this);
  await addUser(this, email, "editor");
});

When("they sign in with that email and password", async function (this: SignInWorld) {
  await submitSignIn(this, this.email, PASSWORD);
});

Then("they see the video list", async function (this: SignInWorld) {
  await this.page!.getByRole("heading", { name: "Videos" }).waitFor();
});

Then("the session cookie is HttpOnly, Secure and SameSite=Lax", async function (this: SignInWorld) {
  const cookies = await this.context!.cookies(this.dashboardUrl);
  const cookie = cookies.find((item) => item.name === "ovod_session");
  assert.ok(cookie);
  assert.deepEqual([cookie.httpOnly, cookie.secure, cookie.sameSite], [true, true, "Lax"]);
});

Then("the session token is stored on the server only as a hash", async function (this: SignInWorld) {
  const cookies = await this.context!.cookies(this.dashboardUrl);
  const token = cookies.find((item) => item.name === "ovod_session")!.value;
  const { rows } = await this.getPool().query<UserSessionRow>("SELECT * FROM user_sessions");
  assert.deepEqual(rows.map((row) => row.token_hash), [hashToken(token)]);
  assert.ok(!JSON.stringify(rows).includes(token));
});

When(
  "someone signs in as {string} with a wrong password",
  async function (this: SignInWorld, email: string) {
    await ensureInstance(this);
    await addUser(this, "editor@example.com", "editor");
    await submitSignIn(this, email, "not the right password");
  },
);

Then("the error says {string}", async function (this: SignInWorld, text: string) {
  assert.equal(await this.page!.getByRole("alert").innerText(), text);
});

When(
  "{int} sign-ins as {string} with a wrong password fail within 15 minutes",
  async function (this: SignInWorld, count: number, email: string) {
    for (let i = 0; i < count; i += 1) {
      await assert.rejects(signIn(this, email, "not the right password"), {
        code: "invalid_credentials",
      });
    }
  },
);

Then(
  "sign-ins as {string} are refused for 15 minutes, even with the right password",
  async function (this: SignInWorld, email: string) {
    await assert.rejects(signIn(this, email), { status: 429, code: "too_many_attempts" });
    const letTimePass = (minutes: number) =>
      this.getPool().query(
        `UPDATE sign_in_throttles SET locked_until = locked_until - make_interval(mins => $1),
           window_started_at = window_started_at - make_interval(mins => $1)
         WHERE key LIKE 'email:%'`,
        [minutes],
      );
    await letTimePass(14);
    await assert.rejects(signIn(this, email), { code: "too_many_attempts" });
    await letTimePass(1);
    await signIn(this, email);
  },
);

Given(/^"([^"]+)" is signed in$/, async function (this: SignInWorld, email: string) {
  await ensureInstance(this);
  await signInAs(this, email, "editor");
});

async function ageSession(
  world: SignInWorld,
  email: string,
  hours: { created: number; active: number },
): Promise<void> {
  await ensureInstance(world);
  await signInAs(world, email, "editor");
  assert.ok(await isSignedIn(world, world.sessions.get(email)!));
  await world.getPool().query(
    `UPDATE user_sessions SET created_at = created_at - make_interval(hours => $1),
       expires_at = expires_at - make_interval(hours => $1),
       last_active_at = now() - make_interval(hours => $2)`,
    [hours.created, hours.active],
  );
  world.email = email;
}

Given(
  "{string} signed in and has been idle for {int} hours",
  async function (this: SignInWorld, email: string, hours: number) {
    await ageSession(this, email, { created: hours, active: hours });
  },
);

Given(
  "{string} signed in {int} days ago and used the dashboard every day since",
  async function (this: SignInWorld, email: string, days: number) {
    await ageSession(this, email, { created: days * 24, active: 1 });
  },
);

When("they open the dashboard", async function (this: SignInWorld) {
  await openDashboard(this, { session: this.sessions.get(this.email)! });
});

Then("they are asked to sign in again", async function (this: SignInWorld) {
  await this.page!.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(new URL(this.page!.url()).pathname, "/sign-in");
  assert.equal(await isSignedIn(this, this.sessions.get(this.email)!), false);
});

When("they sign out", async function (this: SignInWorld) {
  const [session] = this.sessions.values();
  // A copy of the cookie, as someone who stole it would have.
  this.otherSession = Object.assign(Object.create(Object.getPrototypeOf(session)), session, {
    cookies: new Map(session!.cookies),
  });
  const page = await openDashboard(this, { session: session! });
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
});

Then("their session is revoked on the server", async function (this: SignInWorld) {
  const { rows } = await this.getPool().query<UserSessionRow>("SELECT * FROM user_sessions");
  assert.equal(rows.length, 1);
  assert.ok(rows[0]!.revoked_at);
});

Then("a request that reuses the old session cookie is refused", async function (this: SignInWorld) {
  const res = await fetch(`${this.dashboardUrl}/v1/videos`, {
    headers: { cookie: this.otherSession.cookieHeader },
  });
  assert.equal(res.status, 401);
});

Given("{string} is signed in on two browsers", async function (this: SignInWorld, email: string) {
  await ensureInstance(this);
  await signInAs(this, email, "editor");
  this.otherSession = await signIn(this, email);
  this.email = email;
});

When("they change their password in the first browser", async function (this: SignInWorld) {
  await clientFor(this, this.sessions.get(this.email)!).auth.changePassword({
    currentPassword: PASSWORD,
    newPassword: "a brand new password",
  });
});

Then("the session in the second browser is revoked", async function (this: SignInWorld) {
  assert.equal(await isSignedIn(this, this.otherSession), false);
  assert.equal(await isSignedIn(this, this.sessions.get(this.email)!), true);
});

When(
  "a page on another origin sends a request that changes data with their session cookie",
  async function (this: SignInWorld) {
    const [session] = this.sessions.values();
    const res = await session!.fetch(`${this.dashboardUrl}/v1/videos`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example.net" },
      body: JSON.stringify({ title: "Forged" }),
    });
    this.lastResponse = { status: res.status, body: await res.text(), headers: res.headers };
  },
);

When("a user sets a password shorter than 12 characters", async function (this: SignInWorld) {
  await ensureInstance(this);
  const client = await signInAs(this, "editor@example.com", "editor");
  await this.attempt(() =>
    client.auth.changePassword({ currentPassword: PASSWORD, newPassword: "elevenchars" }),
  );
});

Then("the password is refused", async function (this: SignInWorld) {
  assert.ok(this.lastError instanceof OpenVodError);
  assert.equal(this.lastError.code, "password_too_short");
  await signIn(this, "editor@example.com");
});

Given("{string} forgot their password", async function (this: SignInWorld, email: string) {
  await ensureInstance(this);
  await signInAs(this, email, "editor");
  this.email = email;
});

When("the operator resets it with the CLI", async function (this: SignInWorld) {
  const result = await this.runCli(["reset-password", this.email], {
    env: { PUBLIC_DASHBOARD_URL: this.dashboardUrl },
  });
  assert.equal(result.code, 0, result.stderr);
});

Then(
  "all sessions of {string} are revoked",
  async function (this: SignInWorld, email: string) {
    const user = await findUserByEmail(this.getPool(), email);
    // The link signed them in once more, so only look at sessions from before the reset.
    const { rows } = await this.getPool().query<UserSessionRow>(
      `SELECT s.* FROM user_sessions s
       WHERE user_id = $1 AND created_at < (SELECT min(created_at) FROM invitations)`,
      [user?.id ?? null],
    );
    assert.ok(rows.length > 0 && rows.every((row) => row.revoked_at));
    assert.equal(await isSignedIn(this, this.sessions.get(email)!), false);
  },
);

Then(
  "the CLI prints a one-time link for {string} to set a new password",
  async function (this: SignInWorld, email: string) {
    const link = this.cliResult!.stdout.trim();
    assert.ok(link.startsWith(`${this.dashboardUrl}/reset-password#`), link);
    const page = await this.openPage();
    await page.goto(link);
    await page.getByText(email).first().waitFor();
    await page.getByLabel("Password").fill("a brand new password");
    await page.getByRole("button", { name: /Save password/ }).click();
    await page.getByRole("heading", { name: "Videos" }).waitFor();

    const anonymous = clientFor(this, this.sessions.get(email)!);
    await assert.rejects(anonymous.auth.inspectLink({ token: link.split("#")[1]! }), { code: "invalid_link" });
    await signIn(this, email, "a brand new password");
  },
);
