import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openDashboard } from "../../support/accounts.js";
import type { OpenVodWorld } from "../world.js";
import { newContext } from "../hooks.js";

const HEADINGS: Record<string, string> = { English: "Settings", Vietnamese: "Cài đặt" };

const isIn = async (world: OpenVodWorld, language: string): Promise<void> => {
  await world.page!.getByRole("link", { name: HEADINGS[language]!, exact: true }).waitFor();
};

Given("my browser prefers Vietnamese", function (this: OpenVodWorld) {
  this.newBrowserContext = () => newContext({ locale: "vi-VN" });
});

Then("the dashboard is in {word}", async function (this: OpenVodWorld, language: string) {
  await isIn(this, language);
  const tag = { English: "en", Vietnamese: "vi" }[language];
  assert.equal(await this.page!.locator("html").getAttribute("lang"), tag);
});

When(
  "I choose {string} as the language of the dashboard",
  async function (this: OpenVodWorld, name: string) {
    await this.page!.getByRole("group", { name: "Display in" }).getByRole("button", { name }).click();
  },
);

Then("it still is after I reload the page", async function (this: OpenVodWorld) {
  await this.page!.reload();
  await isIn(this, "Vietnamese");
});

When("I sign in with a wrong password in the browser", async function (this: OpenVodWorld) {
  const page = await openDashboard(this, { path: "/sign-in" });
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Mật khẩu").fill("not the password");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
});

Then("I read {string}", async function (this: OpenVodWorld, text: string) {
  await this.page!.getByText(text).waitFor();
});

When(
  "I open {string} and add the title {string} for {string}",
  async function (this: OpenVodWorld, name: string, title: string, language: string) {
    const page = await openDashboard(this, {
      session: [...this.sessions.values()][0]!,
      path: `/videos/${this.videoId(name)}`,
    });
    await page.getByLabel("Translate into").fill(language);
    await page.getByRole("textbox", { name: "Translated name" }).fill(title);
    await page.getByRole("button", { name: "Save translation" }).click();
    await page.getByTestId("translated-title").getByText(title).waitFor();
  },
);
