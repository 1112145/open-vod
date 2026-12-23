import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";

const VIDEO_EXTENSIONS = new Set(
  "3gp avi flv m2ts m4v mkv mov mp4 mpeg mpg mts mxf ogv ts webm wmv".split(" "),
);
const SAMPLE_BYTES = 1024 * 1024;

export interface SourceFile {
  /** Relative to the imported folder, always with "/". */
  path: string;
  absolutePath: string;
  size: number;
}

/** Finds the videos in a folder and its sub-folders. Hidden files are ignored. */
export async function scanFolder(
  root: string,
): Promise<{ videos: SourceFile[]; skipped: string[] }> {
  const videos: SourceFile[] = [];
  const skipped: string[] = [];

  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(relative);
        continue;
      }
      const absolutePath = path.join(root, relative);
      // Follows links to files. Links to folders are left out, because they can form loops.
      const info = await stat(absolutePath).catch(() => null);
      const extension = path.extname(entry.name).slice(1).toLowerCase();
      if (info?.isFile() && info.size > 0 && VIDEO_EXTENSIONS.has(extension)) {
        videos.push({ path: relative, absolutePath, size: info.size });
      } else {
        skipped.push(relative);
      }
    }
  };
  await visit("");
  return { videos, skipped };
}

/** The file name without its extension. macOS splits accents into separate characters; undo that. */
export function titleOf(file: Pick<SourceFile, "path">): string {
  return path.posix.parse(file.path).name.normalize("NFC").trim() || file.path;
}

/** The sub-folders a file is in, outermost first. */
export function foldersOf(file: Pick<SourceFile, "path">): string[] {
  return file.path
    .split("/")
    .slice(0, -1)
    .map((name) => name.normalize("NFC").trim());
}

/**
 * Recognises a file that was imported before, by its place in the folder, its size and its first
 * and last bytes. Reading whole files would make a second run as slow as the first.
 */
export async function externalIdOf(file: SourceFile): Promise<string> {
  const hash = createHash("sha256").update(`${file.path.normalize("NFC")}\0${file.size}\0`);
  const handle = await open(file.absolutePath);
  try {
    const length = Math.min(SAMPLE_BYTES, file.size);
    for (const position of [0, file.size - length]) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return `import:${hash.digest("hex")}`;
}
