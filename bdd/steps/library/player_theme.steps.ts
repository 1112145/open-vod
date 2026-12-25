import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { Library, OpenVodClient } from "@open-vod/sdk";
import { clientFor, openDashboard, signInAs } from "../../support/accounts.js";
import { openHostPage } from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

interface ThemeWorld extends OpenVodWorld {
  owner?: OpenVodClient;
}

/** One orange pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8Dwn4EIAAAwAgIAIhNmmAAAAABJRU5ErkJggg==",
  "base64",
);
const FILES: Record<string, string> = {
  "an SVG file": '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  "text with the name of a PNG": "PNG",
};

const image = (data: Buffer | string): Blob =>
  new Blob([typeof data === "string" ? data : new Uint8Array(data)], { type: "image/png" });

/** An owner who works in the library of the scenario. */
async function ownerOf(world: ThemeWorld): Promise<OpenVodClient> {
  const session = [...world.sessions.values()][0];
  if (session) return clientFor(world, session, world.library.row.slug);
  const email = `owner-${Date.now()}@example.com`;
  await signInAs(world, email, "owner");
  return clientFor(world, world.sessions.get(email)!, world.library.row.slug);
}

When(
  "an owner sets the player colour {string} and uploads a logo",
  async function (this: ThemeWorld, accentColor: string) {
    const owner = await ownerOf(this);
    await owner.library.update({ accentColor });
    await owner.library.setLogo(image(PNG));
  },
);

const settings = async (world: ThemeWorld): Promise<Library> =>
  (await ownerOf(world)).library.get();

Then(
  "the settings show the colour {string} and the address of the logo",
  async function (this: ThemeWorld, accentColor: string) {
    const library = await settings(this);
    assert.equal(library.accentColor, accentColor);
    assert.ok(library.logoUrl?.startsWith(`${this.apiUrl}/logos/${library.id}/`), library.logoUrl!);
  },
);

Then("the logo can be loaded without signing in", async function (this: ThemeWorld) {
  const { logoUrl } = await settings(this);
  const response = await fetch(logoUrl!);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.match(response.headers.get("cache-control")!, /immutable/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
});

Given(
  "library {string} has the player colour {string} and a logo",
  async function (this: ThemeWorld, name: string, accentColor: string) {
    await this.useLibrary(name);
    const owner = await ownerOf(this);
    await owner.library.update({ accentColor });
    await owner.library.setLogo(image(PNG));
  },
);

When("a viewer opens {string}", async function (this: ThemeWorld, title: string) {
  const id = this.videoId(title);
  await this.useLibrary(title === "Intro" ? "Training" : "Marketing");
  await this.allowOrigins(this.pageOrigin);
  await openHostPage(this, id);
  await this.player.getByRole("button", { name: "Play" }).first().waitFor();
});

const accent = (world: ThemeWorld): Promise<string> =>
  world.player
    .locator("html")
    .evaluate((element) => getComputedStyle(element).getPropertyValue("--accent"));

Then(
  "the player uses the colour {string} and shows the logo",
  async function (this: ThemeWorld, color: string) {
    assert.equal(await accent(this), color);
    const logo = this.player.locator("img.logo");
    await logo.waitFor();
    assert.equal(await logo.evaluate((element) => (element as HTMLImageElement).naturalWidth), 1);
  },
);

Then("the player uses its own colour and shows no logo", async function (this: ThemeWorld) {
  assert.equal(await accent(this), "#4f8cff");
  assert.equal(await this.player.locator("img.logo").count(), 0);
});

When(/^an owner uploads (.+) as the logo$/, async function (this: ThemeWorld, file: string) {
  await this.createLibrary();
  const owner = await ownerOf(this);
  await this.attempt(() => owner.library.setLogo(image(FILES[file]!)));
});

When(
  "I choose the colour {string} and a logo in the settings",
  async function (this: ThemeWorld, color: string) {
    const page = await openDashboard(this, {
      session: [...this.sessions.values()][0]!,
      path: `/libraries/${this.library.row.slug}/settings`,
    });
    await page.getByLabel("Colour").fill(color);
    await page.getByRole("button", { name: "Save colour" }).click();
    await page.getByText("Colour saved").waitFor();
    await page
      .getByLabel("Logo file")
      .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
    await page.getByRole("img", { name: "Logo" }).waitFor();
  },
);

When("I remove both in the settings", async function (this: ThemeWorld) {
  const page = this.page!;
  await page.getByRole("button", { name: "Use the original colour" }).click();
  await page.getByRole("button", { name: "Remove logo" }).click();
  await page.getByText("Logo removed").waitFor();
});

Then("the library has no colour and no logo", async function (this: ThemeWorld) {
  const { accentColor, logoUrl } = await settings(this);
  assert.deepEqual([accentColor, logoUrl], [null, null]);
});
