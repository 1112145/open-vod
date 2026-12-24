import { writeFile } from "node:fs/promises";

export interface MappingEntry {
  path: string;
  videoId: string;
}

const csvField = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

export function formatMapping(filename: string, entries: readonly MappingEntry[]): string {
  if (filename.toLowerCase().endsWith(".json")) {
    return `${JSON.stringify(entries, null, 2)}\n`;
  }
  const rows = entries.map(({ path, videoId }) => `${csvField(path)},${videoId}`);
  return `${["path,video_id", ...rows].join("\n")}\n`;
}

export async function writeMapping(
  filename: string,
  entries: readonly MappingEntry[],
): Promise<void> {
  await writeFile(filename, formatMapping(filename, entries));
}
