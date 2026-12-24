import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { findUserByEmail, matchTotpCode, totpCode, totpStep, type UserRow } from "@open-vod/core";
import type { OpenVodClient } from "@open-vod/sdk";
import {
  addUser,
  clientFor,
  ensureInstance,
  openDashboard,
  PASSWORD,
  signInAs,
} from "../../support/accounts.js";
import { HttpSession } from "../../support/http-session.js";
import type { OpenVodWorld } from "../world.js";

interface TwoFactorWorld extends OpenVodWorld {
  email: string;
  secret: Buffer;
  recoveryCodes: string[];
  /** The step after the one used last, because no code works twice. */
  nextStep: number;
  ticket: string;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Reads a secret the way an authenticator app does. */
function decodeBase32(text: string): Buffer {
  const bits = [...text].map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** A code that was not used yet: the clock may be one step off, so there is no need to wait. */
function freshCode(world: TwoFactorWorld): string {
  const step = Math.max(world.nextStep ?? 0, totpStep() - 1);
  assert.ok(step <= totpStep() + 1, "Too many codes for one scenario");
  world.nextStep = step + 1;
  return totpCode(world.secret, step);
}

const visitor = (world: TwoFactorWorld): OpenVodClient =>
  clientFor(world, new HttpSession(world.dashboardUrl));

async function turnOn(world: TwoFactorWorld, email: string, role: "owner" | "editor"): Promise<void> {
  await ensureInstance(world);
  world.email = email;
  const client = await signInAs(world, email, role);
  const setup = await client.auth.beginTwoFactorSetup({ currentPassword: PASSWORD });
  world.secret = decodeBase32(setup.secret);
  await assert.rejects(client.auth.enableTwoFactor({ code: "000000x" }), { code: "invalid_code" });
  ({ recoveryCodes: world.recoveryCodes } = await client.auth.enableTwoFactor({
    code: freshCode(world),
  }));
}

async function ticketFor(world: TwoFactorWorld): Promise<string> {
  const result = await visitor(world).auth.signIn({ email: world.email, password: PASSWORD });
  assert.equal(result.twoFactor, "code");
  return result.ticket!;
}

const row = async (world: TwoFactorWorld): Promise<UserRow> =>
  (await findUserByEmail(world.getPool(), world.email))!;

Given(
  "{string} signs in with a password and has turned on two-factor authentication",
  async function (this: TwoFactorWorld, email: string) {
    await turnOn(this, email, "owner");
  },
);

Given(
  "{string} has turned on two-factor authentication",
  async function (this: TwoFactorWorld, email: string) {
    await turnOn(this, email, "editor");
  },
);

When("they sign in with the right password", async function (this: TwoFactorWorld) {
  const page = await openDashboard(this);
  await page.getByLabel("Email").fill(this.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
});

Then("they are asked for a code from their authenticator app", async function (this: TwoFactorWorld) {
  await this.page!.getByLabel("Code from your authenticator app").waitFor();
  const cookies = await this.context!.cookies(this.dashboardUrl);
  assert.ok(!cookies.some(({ name }) => name === "ovod_session"));
});

Then("they are signed in only after entering a valid code", async function (this: TwoFactorWorld) {
  const page = this.page!;
  const field = page.getByLabel("Code from your authenticator app");
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  const wrong = ["111111", "222222", "333333", "444444"].find(
    (code) => matchTotpCode(this.secret, code) === null,
  )!;
  await field.fill(wrong);
  await submit.click();
  await page.getByRole("alert").getByText("This code is not right").waitFor();
  await field.fill(freshCode(this));
  await submit.click();
  await page.getByRole("heading", { name: "Videos" }).waitFor();
});

Then("no code works twice", async function (this: TwoFactorWorld) {
  const used = totpCode(this.secret, this.nextStep - 1);
  const ticket = await ticketFor(this);
  await assert.rejects(visitor(this).auth.verifyTwoFactor({ ticket, code: used }), {
    code: "invalid_code",
  });
  const { totp_secret_wrapped, totp_recovery_code_hashes } = await row(this);
  assert.ok(!Buffer.from(totp_secret_wrapped!, "base64").includes(this.secret));
  for (const code of this.recoveryCodes) assert.ok(!totp_recovery_code_hashes.includes(code));
});

Then("each recovery code signs them in once", async function (this: TwoFactorWorld) {
  assert.equal(this.recoveryCodes.length, 10);
  const code = this.recoveryCodes[0]!;
  const user = await visitor(this).auth.verifyTwoFactor({ ticket: await ticketFor(this), code });
  assert.equal(user.email, this.email);
  await assert.rejects(
    visitor(this).auth.verifyTwoFactor({ ticket: await ticketFor(this), code }),
    { code: "invalid_code" },
  );
});

Then("an owner can reset their two-factor authentication", async function (this: TwoFactorWorld) {
  const owner = await signInAs(this, "owner@example.com", "owner");
  await owner.users.resetTwoFactor((await row(this)).id);
  const { user } = await visitor(this).auth.signIn({ email: this.email, password: PASSWORD });
  assert.equal(user?.twoFactorEnabled, false);
});

Then("the operator can reset it with the CLI", async function (this: TwoFactorWorld) {
  this.nextStep = 0;
  await turnOn(this, this.email, "editor");
  const result = await this.runCli(["reset-two-factor", this.email]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal((await row(this)).totp_enabled, false);
});

When("they choose a new password through a reset link", async function (this: TwoFactorWorld) {
  const result = await this.runCli(["reset-password", this.email]);
  const token = /#(\S+)/.exec(result.stdout)![1]!;
  const answer = await visitor(this).auth.resetPassword({ token, password: "a new long password" });
  assert.equal(answer.user, undefined);
  this.ticket = answer.ticket!;
});

Then("they are not signed in without a code", async function (this: TwoFactorWorld) {
  await assert.rejects(visitor(this).auth.verifyTwoFactor({ ticket: this.ticket, code: "x" }), {
    code: "invalid_code",
  });
  const code = freshCode(this);
  const user = await visitor(this).auth.verifyTwoFactor({ ticket: this.ticket, code });
  assert.equal(user.email, this.email);
});

Given(
  "an owner requires two-factor authentication for everyone who signs in with a password",
  async function (this: TwoFactorWorld) {
    await ensureInstance(this);
    const owner = await signInAs(this, "owner@example.com", "owner");
    // Whoever asks it of others goes first.
    await assert.rejects(owner.instance.update({ requireTwoFactor: true }), {
      code: "two_factor_not_set_up",
    });
    const setup = await owner.auth.beginTwoFactorSetup({ currentPassword: PASSWORD });
    await owner.auth.enableTwoFactor({ code: totpCode(decodeBase32(setup.secret), totpStep()) });
    await owner.instance.update({ requireTwoFactor: true });
  },
);

When(
  "{string} signs in with a password without having set it up",
  async function (this: TwoFactorWorld, email: string) {
    await addUser(this, email, "editor");
    this.email = email;
    const page = await openDashboard(this);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  },
);

Then(
  "they must set up two-factor authentication before using the dashboard",
  async function (this: TwoFactorWorld) {
    const page = this.page!;
    await page.getByRole("heading", { name: "Set up two-factor authentication" }).waitFor();
    await page.goto(`${this.dashboardUrl}/`);
    await page.getByLabel("Password").waitFor();
    await page.getByLabel("Email").fill(this.email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await page.getByRole("img", { name: /QR code/ }).waitFor();
    await page.getByText("Cannot scan it?").click();
    this.secret = decodeBase32((await page.getByTestId("totp-secret").textContent())!.trim());
    await page.getByLabel("Code from the app").fill(totpCode(this.secret, totpStep()));
    await page.getByRole("button", { name: "Turn on" }).click();
    await page.getByTestId("recovery-codes").waitFor();
    assert.equal(await page.getByTestId("recovery-codes").locator("li").count(), 10);
    await page.getByRole("button", { name: "I saved them" }).click();
    await page.getByRole("heading", { name: "Videos" }).waitFor();
  },
);
