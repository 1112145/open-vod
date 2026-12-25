import { describe, expect, it } from "vitest";
import { splitIntoParts } from "./uploads.js";

async function split(chunks: string[], size: number): Promise<string[]> {
  async function* source() {
    for (const chunk of chunks) yield Buffer.from(chunk);
  }
  const parts: string[] = [];
  for await (const part of splitIntoParts(source(), size)) parts.push(part.toString());
  return parts;
}

describe("splitting a stream into parts", () => {
  it("makes equal parts whatever the size of the chunks", async () => {
    expect(await split(["ab", "cdefgh", "", "i"], 3)).toEqual(["abc", "def", "ghi"]);
    expect(await split(["abcdefgh"], 3)).toEqual(["abc", "def", "gh"]);
    expect(await split([], 3)).toEqual([]);
  });
});
