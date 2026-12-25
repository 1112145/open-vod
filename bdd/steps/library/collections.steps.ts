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

/** The collection of the scenario with this name, which is made on first use. */
const collectionNamed = async (world: OpenVodWorld, name: string): Promise<string> =>
  world.collections.get(name) ?? (await createCollection(world, name));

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
    const collectionId = await collectionNamed(this, collection);
    this.videos.set(title, (await this.client.videos.create({ title, collectionId })).id);
  },
);

When(
  "I move {string} to collection {string}",
  async function (this: OpenVodWorld, title: string, collection: string) {
    const collectionId = await collectionNamed(this, collection);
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

When(
  "I delete the collection {string} and move its contents up",
  async function (this: OpenVodWorld, name: string) {
    await this.attempt(() =>
      this.client.collections.remove(this.collections.get(name)!, { contents: "move_up" }),
    );
  },
);

When(
  "I delete the outer collection {string} and move its contents up",
  async function (this: OpenVodWorld, name: string) {
    const collections = await this.client.collections.list();
    const outer = collections.find((item) => item.name === name && item.parentId === null)!;
    await this.client.collections.remove(outer.id, { contents: "move_up" });
  },
);

Then("there is no collection {string}", async function (this: OpenVodWorld, name: string) {
  const collections = await this.client.collections.list();
  assert.ok(!collections.some((item) => item.name === name));
});

Then(
  "the only collection is {string}, at the top level",
  async function (this: OpenVodWorld, name: string) {
    const collections = await this.client.collections.list();
    assert.deepEqual(collections.map((item) => [item.name, item.parentId]), [[name, null]]);
  },
);
