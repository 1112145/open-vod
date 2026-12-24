import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { OpenVodWorld } from "../world.js";

async function createCollection(world: OpenVodWorld, name: string, parent?: string): Promise<string> {
  const { id } = await world.client.collections.create({
    name,
    parentId: parent ? world.collections.get(parent)! : null,
  });
  world.collections.set(name, id);
  return id;
}

async function titlesIn(world: OpenVodWorld, collection: string): Promise<string[]> {
  const page = await world.client.videos.list({ collectionId: world.collections.get(collection)! });
  return page.videos.map((video) => video.title);
}

When("I create a collection {string}", async function (this: OpenVodWorld, name: string) {
  await createCollection(this, name);
});

When(
  "I create a collection {string} inside {string}",
  async function (this: OpenVodWorld, name: string, parent: string) {
    await createCollection(this, name, parent);
  },
);

Then(
  "{string} is a child of {string}",
  async function (this: OpenVodWorld, name: string, parent: string) {
    const collections = await this.client.collections.list();
    assert.equal(
      collections.find((item) => item.name === name)?.parentId,
      collections.find((item) => item.name === parent)?.id,
    );
  },
);

Given(
  "a video {string} in collection {string}",
  async function (this: OpenVodWorld, title: string, collection: string) {
    const collectionId = await createCollection(this, collection);
    this.videos.set(title, (await this.client.videos.create({ title, collectionId })).id);
  },
);

When(
  "I move {string} to collection {string}",
  async function (this: OpenVodWorld, title: string, collection: string) {
    const collectionId = await createCollection(this, collection);
    await this.client.videos.update(this.videoId(title), { collectionId });
  },
);

Then(
  /^"([^"]+)" is (not )?listed in "([^"]+)"$/,
  async function (this: OpenVodWorld, title: string, not: string | undefined, collection: string) {
    assert.equal((await titlesIn(this, collection)).includes(title), !not);
  },
);

Given(
  "a collection {string} with {int} videos",
  async function (this: OpenVodWorld, name: string, count: number) {
    const collectionId = await createCollection(this, name);
    for (let i = 1; i <= count; i += 1) {
      await this.client.videos.create({ title: `Video ${i}`, collectionId });
    }
  },
);

When("I delete the collection {string}", async function (this: OpenVodWorld, name: string) {
  await this.attempt(() => this.client.collections.remove(this.collections.get(name)!));
});
