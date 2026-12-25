import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { checkedFetch, openApiDocument } from "../../support/contract.js";
import type { OpenVodWorld } from "../world.js";

When("I ask the instance for its OpenAPI document", async function (this: OpenVodWorld) {
  const response = await checkedFetch()(`${this.apiUrl}/v1/openapi.json`);
  assert.equal(response.status, 200);
  this.result = await response.json();
});

Then("it is the one in the documentation", function (this: OpenVodWorld) {
  assert.deepEqual(this.result, openApiDocument);
});

Then("every video in a list looks as it says", async function (this: OpenVodWorld) {
  await this.createLibrary();
  await this.client.videos.create({
    title: "Lesson one",
    metadata: { course: 7 },
    chapters: [{ start: 0, title: "Beginning" }],
  });
  assert.equal((await this.client.videos.list()).videos.length, 1);

  const altered: typeof fetch = async (...args) => {
    const body = (await (await fetch(...args)).json()) as { videos: { title: unknown }[] };
    body.videos[0]!.title = 5;
    return Response.json(body);
  };
  await assert.rejects(
    checkedFetch(altered)(`${this.apiUrl}/v1/videos`, {
      headers: { Authorization: `Bearer ${this.library.key}` },
    }),
    /does not match/,
  );
});
