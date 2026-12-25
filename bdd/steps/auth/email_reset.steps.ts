import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  addUser,
  clientFor,
  ensureInstance,
  isSignedIn,
  openDashboard,
  PASSWORD,
  signIn,
} from "../../support/accounts.js";
import { HttpSession } from "../../support/http-session.js";
import { type MailServer, startMailServer } from "../../support/mail-server.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface ResetWorld extends OpenVodWorld {
  mailServer: MailServer;
}

const NEW_PASSWORD = "quite another password";

Given("SMTP is configured", async function (this: ResetWorld) {
  const server = await startMailServer();
  this.mailServer = server;
  this.cleanups.push(() => server.close());
  this.apiEnvOverrides.SMTP_URL = server.url;
  this.apiEnvOverrides.SMTP_FROM = "open-vod <vod@example.com>";
  await ensureInstance(this);
});

When(
  "someone asks for a password reset for {string}",
  async function (this: ResetWorld, email: string) {
    await addUser(this, email, "editor");
    await signIn(this, email);
    const page = await openDashboard(this);
    await page.getByRole("button", { name: "Forgot your password?" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send a link" }).click();
    await page.getByText("If someone with this email has a password here").waitFor();
  },
);

Then(
  "{string} receives a link that works once and expires after 30 minutes",
  async function (this: ResetWorld, email: string) {
    await waitFor("the mail", async () => this.mailServer.mails.length > 0);
    const [mail] = this.mailServer.mails;
    assert.deepEqual(mail!.to, [email]);
    const link = new RegExp(`${this.dashboardUrl}/reset-password#(\\S+)`).exec(mail!.text);
    assert.ok(link, mail!.text);
    const token = link[1]!;

    const visitor = clientFor(this, new HttpSession(this.dashboardUrl));
    const { expiresAt } = await visitor.auth.inspectLink({ token });
    assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 30 * 60_000) < 60_000, expiresAt);
    const { rows } = await this.getPool().query("SELECT * FROM invitations");
    assert.ok(!JSON.stringify(rows).includes(token));

    // Asking for a link must not sign anyone out: everybody can ask.
    const session = this.sessions.get(email)!;
    assert.equal(await isSignedIn(this, session), true);
    await visitor.auth.resetPassword({ token, password: NEW_PASSWORD });
    assert.equal(await isSignedIn(this, session), false);
    await assert.rejects(visitor.auth.resetPassword({ token, password: PASSWORD }), {
      code: "invalid_link",
    });
    await signIn(this, email, NEW_PASSWORD);
  },
);

Then(
  "the response is the same whether or not the email belongs to a user",
  async function (this: ResetWorld) {
    const ask = async (email: string): Promise<[number, string]> => {
      const res = await fetch(`${this.dashboardUrl}/v1/auth/forgot-password`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      return [res.status, await res.text()];
    };
    const sent = this.mailServer.mails.length;
    // The scenario has asked once for the editor already.
    await ask("nobody@example.com");
    for (const status of [202, 202, 429]) {
      const answer = await ask("editor@example.com");
      assert.equal(answer[0], status);
      assert.deepEqual(await ask("nobody@example.com"), answer);
    }
    await waitFor("the mails", async () => this.mailServer.mails.length === sent + 2);
    assert.ok(this.mailServer.mails.every(({ to }) => to[0] === "editor@example.com"));
  },
);
