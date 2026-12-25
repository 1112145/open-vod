import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { EmbedSecret, Library, OpenVodClient, RenditionName } from "@open-vod/sdk";
import type { Locator } from "playwright";
import { clientFor, ensureInstance, openDashboard, signInAs } from "../../support/accounts.js";
import type { HttpSession } from "../../support/http-session.js";
import { embedUrl } from "../../support/playback.js";
import { runMaintenanceJob } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface LibrariesWorld extends OpenVodWorld {
  sameNames: { collection: string; externalId: string };
  answers: number[];
}

/** The person who is signed in. An owner signs in when the scenario names nobody. */
async function sessionOf(world: OpenVodWorld): Promise<HttpSession> {
  if (world.sessions.size === 0) await signInAs(world, `owner-${Date.now()}@example.com`, "owner");
  return [...world.sessions.values()][0]!;
}

const person = async (world: OpenVodWorld, library?: string): Promise<OpenVodClient> =>
  clientFor(world, await sessionOf(world), library && (await world.useLibrary(library)).row.slug);

// --- Adding, changing and deleting ---

Given("a new instance", async function (this: LibrariesWorld) {
  await ensureInstance(this);
});

When("I add the library {string}", async function (this: LibrariesWorld, name: string) {
  const owner = await person(this);
  await this.attempt(() => owner.libraries.create({ name }));
});

Then("its short name in embed codes is {string}", function (this: LibrariesWorld, slug: string) {
  assert.equal((this.result as Library).slug, slug);
});

Then(
  "it has no videos, allows no site and has an embed secret of its own",
  async function (this: LibrariesWorld) {
    const added = clientFor(this, await sessionOf(this), (this.result as Library).slug);
    assert.deepEqual((await added.videos.list()).videos, []);
    assert.deepEqual((await added.library.get()).allowedOrigins, []);
    const [{ secret }] = (await added.library.embedSecrets()) as [EmbedSecret];
    assert.ok(secret.length >= 32);
    const others = await (await person(this)).library.embedSecrets();
    assert.ok(others.every((other) => other.secret !== secret));
  },
);

When(
  "I add another library with the short name of {string}",
  async function (this: LibrariesWorld, name: string) {
    const { row } = await this.useLibrary(name);
    const owner = await person(this);
    await this.attempt(() => owner.libraries.create({ name: "Another", slug: row.slug }));
  },
);

When(
  "I rename library {string} to {string}",
  async function (this: LibrariesWorld, from: string, to: string) {
    const owner = await person(this, from);
    await this.attempt(() => owner.library.update({ name: to }));
    assert.equal((this.result as Library).name, to);
  },
);

Then("its short name is the same as before", function (this: LibrariesWorld) {
  assert.equal((this.result as Library).slug, this.library.row.slug);
});

When("I delete library {string}", async function (this: LibrariesWorld, name: string) {
  const { row } = await this.useLibrary(name);
  const owner = await person(this);
  await this.attempt(() => owner.libraries.remove(row.slug));
});

When(
  "the video {string} is deleted and its files are purged",
  async function (this: LibrariesWorld, title: string) {
    const id = this.videoId(title);
    await this.client.videos.remove(id);
    await this.getPool().query(
      "UPDATE videos SET deleted_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    await runMaintenanceJob(this);
  },
);

Then(
  "library {string} is gone and its API keys no longer work",
  async function (this: LibrariesWorld, name: string) {
    assert.equal(this.lastError, undefined);
    const { row } = await this.useLibrary(name);
    const left = await (await person(this)).libraries.list();
    assert.ok(left.length > 0 && left.every((library) => library.id !== row.id));
    await assert.rejects(this.client.videos.list(), { status: 401 });
  },
);

When(
  "an operator creates an API key for library {string} on the command line",
  async function (this: LibrariesWorld, name: string) {
    const { row } = await this.useLibrary(name);
    const { code, stdout, stderr } = await this.runCli([
      "create-api-key", "Import", "--library", row.slug,
    ]);
    assert.equal(code, 0, stderr);
    this.library = { row, key: stdout.trim() };
  },
);

Then("that key works in library {string}", async function (this: LibrariesWorld, name: string) {
  const { id } = await this.client.library.get();
  assert.equal(id, this.libraries.get(name)!.row.id);
});

// --- What is in them ---

Given(
  "a video {string} in library {string}",
  async function (this: LibrariesWorld, title: string, library: string) {
    await this.useLibrary(library);
    this.videos.set(title, (await this.client.videos.create({ title })).id);
  },
);

Then(
  /^I (do not )?find "([^"]+)" in library "([^"]+)"$/,
  async function (this: LibrariesWorld, not: string | undefined, title: string, library: string) {
    const client = await person(this, library);
    const { videos } = await client.videos.list();
    assert.deepEqual(videos.map((video) => video.title), not ? [] : [title]);
    const video = client.videos.get(this.videoId(title));
    if (not) await assert.rejects(video, { code: "video_not_found" });
    else assert.equal((await video).title, title);
  },
);

async function addSameNames(world: LibrariesWorld): Promise<void> {
  const { collection, externalId } = world.sameNames;
  const { id: collectionId } = await world.client.collections.create({ name: collection });
  await world.client.videos.create({ title: "Lesson", externalId, collectionId });
}

Given(
  "a collection {string} and a video with the external ID {string} in library {string}",
  async function (this: LibrariesWorld, collection: string, externalId: string, library: string) {
    this.sameNames = { collection, externalId };
    await this.useLibrary(library);
    await addSameNames(this);
  },
);

When(
  "I create the same collection and a video with the same external ID in library {string}",
  async function (this: LibrariesWorld, library: string) {
    await this.useLibrary(library);
    await addSameNames(this);
  },
);

Then("each of the two libraries has one of each", async function (this: LibrariesWorld) {
  assert.equal(this.libraries.size, 2);
  for (const name of this.libraries.keys()) {
    await this.useLibrary(name);
    const collections = await this.client.collections.list();
    const { videos } = await this.client.videos.list();
    assert.deepEqual(collections.map((item) => item.name), [this.sameNames.collection]);
    assert.deepEqual(videos.map((item) => item.externalId), [this.sameNames.externalId]);
  }
});

Given(
  /^a library that makes the renditions (.+)$/,
  async function (this: LibrariesWorld, renditions: string) {
    const owner = await person(this, "Training");
    await owner.library.update({ renditions: renditions.split(", ") as RenditionName[] });
  },
);

// --- Playback ---

When(
  "a viewer opens {string} with a token signed by library {string}",
  async function (this: LibrariesWorld, title: string, signer: string) {
    const video = this.videoId(title);
    const addresses = [this.library.row.slug, (await this.useLibrary(signer)).row.slug];
    const token = this.signToken(video);
    // The address names a library too, and a viewer can change it.
    this.answers = [];
    for (const library of addresses) {
      const res = await fetch(`${this.apiUrl}/play/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: this.playerUrl },
        body: JSON.stringify({ library, video, token }),
      });
      this.answers.push(res.status);
    }
  },
);

Then("the viewer gets no playback session", async function (this: LibrariesWorld) {
  assert.deepEqual(this.answers, [401, 404]);
  const sessions = await this.getPool().query(
    "SELECT 1 FROM playback_sessions WHERE video_id = ANY($1::uuid[])",
    [[...this.videos.values()]],
  );
  assert.equal(sessions.rowCount, 0);
});

Given(
  "library {string} allows the origin {string}",
  async function (this: LibrariesWorld, library: string, origin: string) {
    await this.useLibrary(library);
    await this.allowOrigins(origin);
  },
);

Then(
  "only {string} can embed videos of library {string}",
  async function (this: LibrariesWorld, origin: string, library: string) {
    await this.useLibrary(library);
    const res = await fetch(embedUrl(this, "any-video", "no-token"));
    assert.equal(res.headers.get("content-security-policy"), `frame-ancestors ${origin}`);
  },
);

// --- Dashboard ---

const videoRow = (world: OpenVodWorld, title: string): Locator =>
  world.page!.getByTestId("video-row").filter({ hasText: title });

const switcher = (world: OpenVodWorld): Locator =>
  world.page!.getByRole("combobox", { name: "Library" });

When(
  "I open the dashboard and switch to library {string}",
  async function (this: LibrariesWorld, library: string) {
    const { row } = await this.useLibrary(library);
    await openDashboard(this, { session: await sessionOf(this) });
    await switcher(this).selectOption(row.slug);
  },
);

Then(
  "I see {string} but not {string}",
  async function (this: LibrariesWorld, title: string, other: string) {
    await videoRow(this, title).waitFor();
    assert.equal(await videoRow(this, other).count(), 0);
  },
);

Then(
  "the address of the page leads to the same library again",
  async function (this: LibrariesWorld) {
    // As in the browser of a colleague, which does not know what was opened last here.
    await this.page!.evaluate(() => localStorage.clear());
    await this.page!.reload();
    await this.page!.getByTestId("video-row").first().waitFor();
    assert.equal(await switcher(this).inputValue(), this.library.row.slug);
  },
);

When(
  "I add the library {string} in the dashboard",
  async function (this: LibrariesWorld, name: string) {
    const page = await openDashboard(this, { session: await sessionOf(this) });
    await page.getByRole("button", { name: "Add a library" }).click();
    await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Add library" }).click();
  },
);

When(
  /^I choose the renditions (\d+p) and (\d+p) in its settings$/,
  async function (this: LibrariesWorld, first: string, second: string) {
    const boxes = this.page!.getByRole("group", { name: "Qualities" }).getByRole("checkbox");
    await boxes.first().waitFor();
    for (const box of await boxes.all()) {
      await box.setChecked([first, second].includes(await box.inputValue()));
    }
    await this.page!.getByRole("button", { name: "Save", exact: true }).click();
    await this.page!.getByText("Settings saved").waitFor();
  },
);

Then(
  /^new videos of library "([^"]+)" are made in (.+)$/,
  async function (this: LibrariesWorld, name: string, renditions: string) {
    const libraries = await (await person(this)).libraries.list();
    const library = libraries.find((item) => item.name === name);
    assert.deepEqual(library?.renditions, renditions.split(", "));
  },
);

When("I delete the library in the dashboard", async function (this: LibrariesWorld) {
  const page = this.page!;
  await page.getByRole("button", { name: "Delete library" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete library" }).click();
});

Then(
  "the dashboard shows library {string} again",
  async function (this: LibrariesWorld, name: string) {
    await this.page!.waitForURL(/\/videos$/);
    assert.deepEqual(await switcher(this).locator("option").allTextContents(), [name]);
  },
);
