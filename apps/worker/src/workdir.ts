import { mkdtemp, readdir, rm } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

const PREFIX = `ovod-${hostname()}-`;

/** Runs `fn` with a scratch folder that is removed afterwards, whatever happens. */
export async function withWorkDir<T>(
  label: string,
  fn: (workDir: string) => Promise<T>,
): Promise<T> {
  const workDir = await mkdtemp(join(tmpdir(), `${PREFIX}${process.pid}-${label}-`));
  try {
    return await fn(workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the scratch folders of workers on this machine that were killed, so they cannot fill
 * the disk. Call it before taking jobs: folders with our own process ID are from a past life.
 */
export async function removeStaleWorkDirs(): Promise<void> {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const pid = Number.parseInt(name.slice(PREFIX.length), 10);
    if (pid !== process.pid && isRunning(pid)) continue;
    await rm(join(tmpdir(), name), { recursive: true, force: true });
  }
}
