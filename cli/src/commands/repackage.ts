import { OpenVodError } from "@open-vod/sdk";
import { connectToApi } from "../api.js";
import { print, say } from "../output.js";
import { UsageError } from "../usage.js";
import { parseArgs } from "node:util";

export async function repackage(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { all: { type: "boolean" } } });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (Boolean(values.all) === positionals.length > 0) {
    throw new UsageError("Name the videos to repackage, or use --all for every video");
  }

  const client = await connectToApi();
  const ids = [...positionals];
  if (values.all) {
    for await (const video of client.videos.all()) ids.push(video.id);
  }

  const totals = { queued: 0, skipped: 0, failed: 0 };
  for (const id of ids) {
    try {
      await client.videos.repackage(id);
      totals.queued += 1;
      print(`queued   ${id}`);
    } catch (error) {
      if (!(error instanceof OpenVodError) || error.status === 401 || error.status === 0) {
        throw error;
      }
      // With --all, videos that were never processed are expected.
      const isSkip = Boolean(values.all) && error.status === 409;
      totals[isSkip ? "skipped" : "failed"] += 1;
      print(`${isSkip ? "skipped " : "failed  "} ${id}: ${error.message}`);
    }
  }
  say(
    `${totals.queued} queued, ${totals.skipped} skipped, ${totals.failed} failed. ` +
      "Videos that play now keep playing until their new files are ready.",
  );
  if (totals.failed > 0) process.exitCode = 1;
}
