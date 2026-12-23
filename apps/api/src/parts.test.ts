import { GIB, MIB, planParts } from "@open-vod/core";
import { partSizeFor } from "@open-vod/sdk";
import { expect, it } from "vitest";

it("the SDK predicts the part size the API chooses", () => {
  for (const size of [1, 16 * MIB, 20 * GIB, 156.25 * GIB, 157 * GIB, 200 * GIB, 500 * GIB]) {
    expect(partSizeFor(size)).toBe(planParts(size).partSizeBytes);
  }
});
