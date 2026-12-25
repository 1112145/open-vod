import { readFile } from "node:fs/promises";
import type { Chapter } from "@open-vod/sdk";
import { UsageError } from "../usage.js";

/** A video that another host still has. docs/migration.md describes the format. */
export interface ListedVideo {
  /** What the other host calls it. */
  externalId: string;
  title: string;
  /** Where the server can fetch the file. */
  url: string;
  collection?: string | null;
  chapters?: Chapter[];
  captions?: { language: string; label?: string; url: string }[];
}

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** Finds the mistakes that would otherwise show only halfway. The API checks the rest. */
export function parseList(text: string): ListedVideo[] {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`The list is not valid JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(list)) throw new UsageError("The list must be a JSON array of videos");

  const seen = new Set<string>();
  for (const [index, item] of (list as Partial<ListedVideo>[]).entries()) {
    const where = `Video ${index + 1} of the list`;
    for (const field of ["externalId", "title", "url"] as const) {
      if (!isText(item?.[field])) throw new UsageError(`${where} has no "${field}"`);
    }
    for (const field of ["chapters", "captions"] as const) {
      if (item[field] !== undefined && !Array.isArray(item[field])) {
        throw new UsageError(`${where}: "${field}" must be an array`);
      }
    }
    for (const captions of item.captions ?? []) {
      if (!isText(captions?.language) || !isText(captions.url)) {
        throw new UsageError(`${where}: captions need "language" and "url"`);
      }
    }
    if (seen.has(item.externalId!)) {
      throw new UsageError(`The list has "${item.externalId}" more than once`);
    }
    seen.add(item.externalId!);
  }
  return list as ListedVideo[];
}

/** Reads a file, or standard input for "-". */
export async function readList(source: string): Promise<ListedVideo[]> {
  if (source !== "-") {
    return parseList(
      await readFile(source, "utf8").catch((error: Error) => {
        throw new UsageError(`Cannot read the list: ${error.message}`);
      }),
    );
  }
  let text = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk;
  return parseList(text);
}
