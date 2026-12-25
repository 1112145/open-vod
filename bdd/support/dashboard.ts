import { readFile } from "node:fs/promises";
import type { Locator } from "playwright";
import type { OpenVodWorld } from "../steps/world.js";
import { makeClip } from "./media.js";

/** A video in the list of the page that is open. */
export const videoRow = (world: OpenVodWorld, title: string): Locator =>
  world.page!.getByTestId("video-row").filter({ hasText: title });

/** Drops a video file on this part of the page, as if someone dragged it there from the computer. */
export async function dropVideoFile(target: Locator, filename: string): Promise<void> {
  const bytes = await readFile(await makeClip({ width: 640, height: 360, seconds: 10 }));
  const dataTransfer = await target.page().evaluateHandle(
    ([base64, name]) => {
      const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], name, { type: "video/mp4" }));
      return transfer;
    },
    [bytes.toString("base64"), filename] as const,
  );
  for (const event of ["dragenter", "dragover", "drop"]) {
    await target.dispatchEvent(event, { dataTransfer });
  }
}
