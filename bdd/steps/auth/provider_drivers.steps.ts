import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { OpenVodClient } from "@open-vod/sdk";
import { addUser, clientFor, ensureInstance, isSignedIn, openDashboard } from "../../support/accounts.js";
import type { HttpSession } from "../../support/http-session.js";
import {
  addProviderSettings,
  completeProviderSignIn,
  configureProvider,
} from "../../support/providers.js";
import type { OpenVodWorld } from "../world.js";

interface DriverWorld extends OpenVodWorld {
  /** Of the last sign-in through a provider. */
  outcome: { session: HttpSession; error: string | null };
  answer: Response;
  backend: OpenVodClient;
}

// --- OAuth 2.0 ---

Given(
  "a provider {string} with the driver {string} and its authorize, access and profile URLs",
  async function (this: DriverWorld, name: string, driver: string) {
    await configureProvider(this, name);
    const { issuer } = this.provider!;
    addProviderSettings(this, name, {
      DRIVER: driver,
      AUTHORIZE_URL: `${issuer}/authorize`,
      ACCESS_URL: `${issuer}/token`,
      PROFILE_URL: `${issuer}/profile`,
      IDENTIFIER_KEY: "id",
      TRUST_EMAIL: "true",
    });
  },
);

Then(
  "the account is found by the profile field named in AUTH_GITHUB_IDENTIFIER_KEY",
  async function (this: DriverWorld) {
    const before = await clientFor(this, this.outcome.session).auth.session();
    const { rows } = await this.getPool().query("SELECT subject FROM user_identities");
    assert.deepEqual(rows, [{ subject: "4711" }]);

    // Neither the address nor anything else leads to another account.
    this.provider!.person = { sub: "someone-else", email: "dana@new.example.com" };
    const { session, error } = await completeProviderSignIn(this, "github");
    assert.equal(error, null);
    assert.equal((await clientFor(this, session).auth.session()).id, before.id);
  },
);

// --- A reverse proxy ---

Given(
  "a provider {string} with the driver {string} that trusts the header {string} from {word} only",
  async function (this: DriverWorld, name: string, driver: string, header: string, range: string) {
    addProviderSettings(this, name, {
      DRIVER: driver,
      EMAIL_HEADER: header,
      TRUSTED_PROXIES: range,
      ALLOW_PUBLIC_REGISTRATION: "true",
    });
    // The web server of the dashboard, which passes requests on.
    this.apiEnvOverrides.TRUSTED_PROXIES = "127.0.0.1,::1";
    await ensureInstance(this);
  },
);

When(
  /^a request from (\S+) carries the header "([^":]+): ([^"]+)"$/,
  async function (this: DriverWorld, ip: string, header: string, value: string) {
    this.answer = await fetch(`${this.dashboardUrl}/v1/auth/providers/proxy/login`, {
      headers: { [header]: value, "x-forwarded-for": ip },
      redirect: "manual",
    });
  },
);

Then("{string} gets a session", async function (this: DriverWorld, email: string) {
  assert.equal(this.answer.status, 302);
  assert.equal(this.answer.headers.get("location"), `${this.dashboardUrl}/`);
  const cookie = this.answer.headers.getSetCookie()[0]!.split(";")[0]!;
  const res = await fetch(`${this.dashboardUrl}/v1/auth/session`, { headers: { cookie } });
  assert.equal(((await res.json()) as { user: { email: string } }).user.email, email);
});

Then("the request is refused with status {int}", async function (this: DriverWorld, status: number) {
  assert.equal(this.answer.status, status);
  assert.deepEqual(this.answer.headers.getSetCookie(), []);
});

// --- Sessions at the provider ---

const PERSON = { sub: "u-123", email: "dana@example.com", email_verified: true };

async function signInAtCompany(world: DriverWorld, email: string, provider: string): Promise<void> {
  await configureProvider(world, provider, { ALLOW_PUBLIC_REGISTRATION: "true" });
  world.provider!.person = { ...PERSON, email };
  await ensureInstance(world);
  world.outcome = await completeProviderSignIn(world, provider);
  assert.equal(world.outcome.error, null);
}

Given(
  "{string} signed in through {string}",
  async function (this: DriverWorld, email: string, provider: string) {
    await signInAtCompany(this, email, provider);
  },
);

When("they sign out of the dashboard", async function (this: DriverWorld) {
  const page = await openDashboard(this, { session: this.outcome.session });
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(`${this.dashboardUrl}/sign-in`);
});

Then("they are sent to the provider's end-session endpoint", async function (this: DriverWorld) {
  assert.equal(this.provider!.endedSessions.length, 1);
  const [params] = this.provider!.endedSessions;
  assert.equal(params!.get("post_logout_redirect_uri"), `${this.dashboardUrl}/sign-in`);
  assert.equal(params!.get("id_token_hint")?.split(".").length, 3);
  assert.equal(await isSignedIn(this, this.outcome.session), false);
});

When(
  "somebody chooses {string} on the sign-in page",
  async function (this: DriverWorld, name: string) {
    const page = await openDashboard(this, { path: "/sign-in" });
    await page.getByRole("link", { name }).click();
    await page.getByRole("button", { name: "Sign out" }).waitFor();
  },
);

Then("the provider is asked to show its sign-in form again", function (this: DriverWorld) {
  const prompts = this.provider!.authorizations.map((request) => request.get("prompt"));
  assert.deepEqual(prompts, [null, "login"]);
});

Given(
  "{string} signed in through {string} and the provider issued a refresh token",
  async function (this: DriverWorld, email: string, provider: string) {
    await configureProvider(this, provider);
    this.provider!.issuesRefreshTokens = true;
    await signInAtCompany(this, email, provider);
  },
);

/** Lets the time between two checks pass. */
async function letTimePass(world: DriverWorld, minutes: number): Promise<void> {
  await world
    .getPool()
    .query(
      "UPDATE user_sessions SET provider_checked_at = provider_checked_at - make_interval(mins => $1)",
      [minutes],
    );
}
const refreshes = (world: DriverWorld): number =>
  world.provider!.tokenRequests.filter((form) => form.get("grant_type") === "refresh_token").length;

When(
  "the provider disables the account of {string}",
  async function (this: DriverWorld, _email: string) {
    // While nothing has changed there, each check is followed by another one.
    for (const count of [1, 2]) {
      await letTimePass(this, 15);
      assert.equal(await isSignedIn(this, this.outcome.session), true);
      assert.equal(await isSignedIn(this, this.outcome.session), true);
      assert.equal(refreshes(this), count);
    }
    this.provider!.disabled.add(PERSON.sub);
  },
);

Then("their dashboard session ends within 15 minutes", async function (this: DriverWorld) {
  const { rows } = await this.getPool().query("SELECT * FROM user_sessions");
  assert.ok(rows[0].refresh_token_wrapped);
  await letTimePass(this, 15);
  assert.equal(await isSignedIn(this, this.outcome.session), false);
  const after = await this.getPool().query("SELECT revoked_at FROM user_sessions");
  assert.ok(after.rows[0].revoked_at);
});

When("the provider is down when the next check is due", async function (this: DriverWorld) {
  await this.provider!.stop();
  await letTimePass(this, 15);
});

Then("they stay signed in", async function (this: DriverWorld) {
  assert.equal(await isSignedIn(this, this.outcome.session), true);
});

// --- Access tokens for the API ---

Given(
  "the provider {string} is trusted for API calls with the audience {string}",
  async function (this: DriverWorld, name: string, audience: string) {
    // Never the audience of ID tokens, which is the client ID.
    await configureProvider(this, name, { API_AUDIENCE: audience, CLIENT_ID: "dashboard" });
  },
);

Given(
  "its claim {string} with the value {string} maps to the API scope {string}",
  async function (this: DriverWorld, claim: string, value: string, scope: string) {
    addProviderSettings(this, "company", {
      API_SCOPE_CLAIM: claim,
      API_SCOPE_MAPPING: JSON.stringify({ [value]: scope }),
    });
    await ensureInstance(this);
    await addUser(this, "owner@example.com", "owner");
  },
);

When(
  "a backend calls the API with an access token from {string} for the audience {string} and {string} {string}",
  async function (
    this: DriverWorld,
    _provider: string,
    audience: string,
    claim: string,
    value: string,
  ) {
    const token = await this.provider!.apiToken(audience, { [claim]: value });
    this.backend = new OpenVodClient({ baseUrl: this.apiUrl, apiKey: token });
  },
);

Then("it can create playback sessions", async function (this: DriverWorld) {
  // A video that counts as ready: this instance has no worker of its own.
  const { rows } = await this.getPool().query<{ id: string }>(
    `WITH library AS (SELECT id FROM libraries ORDER BY created_at LIMIT 1),
       video AS (
         INSERT INTO videos (library_id, title, status)
         SELECT id, 'Lesson 1', 'ready' FROM library RETURNING id, library_id
       )
     INSERT INTO video_versions (video_id, library_id, version, status)
     SELECT id, library_id, 1, 'ready' FROM video
     RETURNING video_id AS id`,
  );
  this.currentVideoId = rows[0]!.id;
  await this.getPool().query(
    `UPDATE videos SET current_version_id = (SELECT id FROM video_versions WHERE video_id = $1)
     WHERE id = $1`,
    [this.currentVideoId],
  );
  const session = await this.backend.videos.createPlaybackSession(this.currentVideoId, {
    viewerId: "student-42",
  });
  assert.ok(session.manifestUrl);
});

Then("deleting a video is refused with status {int}", async function (this: DriverWorld, status: number) {
  await assert.rejects(this.backend.videos.remove(this.currentVideoId!), {
    status,
    code: "forbidden",
  });
});

Then(
  "an access token for another audience, or an expired one, is refused with status {int}",
  async function (this: DriverWorld, status: number) {
    const claims = { vod_scope: "playback" };
    for (const token of [
      await this.provider!.apiToken("another-service", claims),
      await this.provider!.apiToken("open-vod", claims, "-1m"),
      "not-a-token",
    ]) {
      const client = new OpenVodClient({ baseUrl: this.apiUrl, apiKey: token });
      await assert.rejects(client.videos.list(), { status });
    }
  },
);
