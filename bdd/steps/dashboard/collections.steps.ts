import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import type { Locator, Page } from "playwright";
import { openDashboard } from "../../support/accounts.js";
import { dropVideoFile, videoRow } from "../../support/dashboard.js";
import type { OpenVodWorld } from "../world.js";

/** Opens the library of the scenario, at the top level. */
const openLibrary = (world: OpenVodWorld): Promise<Page> =>
  openDashboard(world, {
    session: [...world.sessions.values()][0]!,
    path: `/libraries/${world.library.row.slug}/videos`,
  });

const tile = (world: OpenVodWorld, collection: string): Locator =>
  world.page!.getByTestId("collection").filter({ hasText: collection });

/**
 * Whether a person sees the element. A click is no proof: it goes through everything on top that
 * takes no pointer events, such as an open dialog behind a newer one.
 */
function isOnTop(element: Element): boolean {
  const style = document.createElement("style");
  style.textContent = "* { pointer-events: auto !important }";
  document.head.append(style);
  const { x, y, width, height } = element.getBoundingClientRect();
  const top = document.elementFromPoint(x + width / 2, y + height / 2);
  style.remove();
  return element.contains(top);
}

When("I open the library in the dashboard", async function (this: OpenVodWorld) {
  await openLibrary(this);
});

When("I open the collection {string}", async function (this: OpenVodWorld, name: string) {
  await tile(this, name).getByRole("link", { name }).click();
});

Then("I see the collection {string}", async function (this: OpenVodWorld, name: string) {
  await tile(this, name).waitFor();
});

Then(
  "I see {string} and {string}",
  async function (this: OpenVodWorld, title: string, other: string) {
    await videoRow(this, title).waitFor();
    await videoRow(this, other).waitFor();
  },
);

When(
  "I drag {string} onto the collection {string}",
  async function (this: OpenVodWorld, title: string, collection: string) {
    const page = await openLibrary(this);
    await videoRow(this, title).dragTo(tile(this, collection));
    await page.getByText(`"${title}" moved to ${collection}`).waitFor();
  },
);

When(
  "I drop the video file {string} on the collection {string}",
  async function (this: OpenVodWorld, filename: string, collection: string) {
    await openLibrary(this);
    await tile(this, collection).waitFor();
    await dropVideoFile(tile(this, collection), filename);
    await tile(this, collection).getByText("1 video").waitFor();
  },
);

When(
  "I select {string} and {string} and move them to {string}",
  async function (this: OpenVodWorld, first: string, second: string, collection: string) {
    const page = await openLibrary(this);
    await page.getByRole("checkbox", { name: `Select ${first}` }).check();
    await page.getByRole("checkbox", { name: `Select ${second}` }).check();
    await page.getByRole("button", { name: "Move to…" }).click();
    await page.getByRole("dialog").getByRole("radio", { name: collection }).check();
    await page.getByRole("dialog").getByRole("button", { name: "Move here" }).click();
    await page.getByText(`2 videos moved to ${collection}`).waitFor();
  },
);

When("I search for {string} in the dashboard", async function (this: OpenVodWorld, text: string) {
  const page = await openLibrary(this);
  await page.getByLabel("Search titles").fill(text);
});

Then(
  "I see that {string} is in {string}",
  async function (this: OpenVodWorld, title: string, collection: string) {
    await videoRow(this, title).getByRole("link", { name: collection }).waitFor();
  },
);

When(
  "I delete the collection {string} in the dashboard",
  async function (this: OpenVodWorld, name: string) {
    const page = await openLibrary(this);
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const question = page.getByRole("alertdialog");
    await question.getByText("No video is deleted").waitFor();
    const answer = question.getByRole("button", { name: "Delete collection" });
    assert.ok(await answer.evaluate(isOnTop), "Something covers the question");
    await answer.click();
    await tile(this, name).waitFor({ state: "detached" });
  },
);
