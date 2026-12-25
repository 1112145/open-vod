import { writeFile } from "node:fs/promises";

/** What a video was before, and the video it became. */
export type MappingEntry =
  | { path: string; videoId: string }
  | { externalId: string; videoId: string };

const csvField = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

export function formatMapping(filename: string, entries: readonly MappingEntry[]): string {
  if (filename.toLowerCase().endsWith(".json")) {
    return `${JSON.stringify(entries, null, 2)}\n`;
  }
  const header = entries[0] && "externalId" in entries[0] ? "external_id" : "path";
  const rows = entries.map(
    (entry) => `${csvField("path" in entry ? entry.path : entry.externalId)},${entry.videoId}`,
  );
  return `${[`${header},video_id`, ...rows].join("\n")}\n`;
}

export async function writeMapping(
  filename: string,
  entries: readonly MappingEntry[],
): Promise<void> {
  await writeFile(filename, formatMapping(filename, entries));
}
