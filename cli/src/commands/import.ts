import { stat } from "node:fs/promises";
import path from "node:path";
import { OpenVodError, type Video } from "@open-vod/sdk";
import { connectToApi } from "../api.js";
import { createCollectionResolver } from "../import/collections.js";
import { createLimiter } from "../import/limiter.js";
import { type MappingEntry, writeMapping } from "../import/mapping.js";
import { externalIdOf, foldersOf, scanFolder, type SourceFile, titleOf } from "../import/scan.js";
import { uploadRemainingParts } from "../import/upload.js";
import { print, say } from "../output.js";
import { readArgs, UsageError } from "../usage.js";

const GIB = 1024 ** 3;

function readParallel(raw: string | undefined): number {
  const value = Number(raw ?? 4);
  if (!Number.isInteger(value) || value < 1 || value > 32) {
    throw new UsageError("--parallel must be a whole number from 1 to 32");
  }
  return value;
}

function readNetwork(raw: string | undefined): "public" | "internal" {
  const value = raw?.trim() || "public";
  if (value !== "public" && value !== "internal") {
    throw new UsageError('OPEN_VOD_STORAGE_NETWORK must be "public" or "internal"');
  }
  return value;
}

/** Whether a video still waits for its first complete source file. */
function needsUpload(video: Video): boolean {
  return (
    video.status === "created" ||
    video.status === "uploading" ||
    (video.status === "failed" && video.error?.code === "upload_expired")
  );
}

export async function importFolder(args: string[]): Promise<void> {
  const { values, positionals } = readArgs(
    args,
    {
      collections: { type: "boolean" },
      mapping: { type: "string" },
      parallel: { type: "string" },
    },
    ["folder"],
  );
  const root = path.resolve(positionals[0]!);
  const parallel = readParallel(values.parallel);
  const network = readNetwork(process.env.OPEN_VOD_STORAGE_NETWORK);
  if (!(await stat(root).catch(() => null))?.isDirectory()) {
    throw new UsageError(`${root} is not a folder`);
  }

  const client = await connectToApi();
  const { videos: files, skipped } = await scanFolder(root);
  for (const file of skipped) print(`skipped   ${file} (not a video)`);

  const resolveCollection = values.collections ? await createCollectionResolver(client) : null;
  const mapping = new Map<string, string>();
  const totals = { imported: 0, existing: 0, failed: 0 };
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  let sentBytes = 0;

  const saveMapping = async (): Promise<void> => {
    if (!values.mapping) return;
    const entries: MappingEntry[] = files.flatMap((file) => {
      const videoId = mapping.get(file.path);
      return videoId ? [{ path: file.path, videoId }] : [];
    });
    await writeMapping(values.mapping, entries);
  };

  const limitParts = createLimiter(parallel);
  const importFile = async (file: SourceFile): Promise<void> => {
    const externalId = await externalIdOf(file);
    const found = (await client.videos.list({ externalId, limit: 1 })).videos[0];
    if (found && !needsUpload(found)) {
      mapping.set(file.path, found.id);
      totals.existing += 1;
      print(`exists    ${file.path} -> ${found.id} (already imported)`);
      return;
    }

    const video =
      found ??
      (await client.videos.create({
        title: titleOf(file),
        externalId,
        collectionId: resolveCollection ? await resolveCollection(foldersOf(file)) : null,
        metadata: { importPath: file.path },
      }));
    const upload = video.upload
      ? await client.uploads.get(video.upload.id)
      : await client.uploads.open(video.id, {
          filename: path.basename(file.path),
          fileSize: file.size,
        });
    await uploadRemainingParts(
      {
        client,
        network,
        limit: limitParts,
        onProgress: (bytes) => {
          sentBytes += bytes;
        },
      },
      upload,
      file,
    );
    await client.uploads.complete(upload.id, { priority: "bulk" });
    mapping.set(file.path, video.id);
    totals.imported += 1;
    print(`imported  ${file.path} -> ${video.id}`);
  };

  const showProgress = process.stderr.isTTY
    ? setInterval(() => {
        const done = totals.imported + totals.existing + totals.failed;
        process.stderr.write(
          `\r${done} of ${files.length} files, ${(sentBytes / GIB).toFixed(2)} GiB sent of at most ${(totalBytes / GIB).toFixed(2)} GiB `,
        );
      }, 1000)
    : undefined;
  const stop = (): void => {
    say("\nStopped. Run the same command again to continue where it stopped.");
    process.exit(130);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  // A revoked key would fail for every file, so that ends the whole import.
  let fatal: unknown;
  const limitFiles = createLimiter(parallel);
  try {
    await Promise.all(
      files.map((file) =>
        limitFiles(async () => {
          if (fatal) return;
          try {
            await importFile(file);
          } catch (error) {
            if (error instanceof OpenVodError && error.status === 401) fatal = error;
            totals.failed += 1;
            print(`failed    ${file.path}: ${error instanceof Error ? error.message : error}`);
          }
        }),
      ),
    );
  } finally {
    clearInterval(showProgress);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await saveMapping();
  }

  if (fatal) throw fatal;
  say(
    `${totals.imported} imported, ${totals.existing} already imported, ${skipped.length} skipped, ${totals.failed} failed`,
  );
  if (totals.failed > 0) process.exitCode = 1;
}
