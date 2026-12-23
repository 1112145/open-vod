const MIB = 1024 ** 2;
const MIN_PART_SIZE = 16 * MIB;
const MAX_PARTS = 10_000;

/**
 * The part size the API chooses for a file, for upload libraries that want to know it before
 * they open the upload.
 */
export function partSizeFor(fileSize: number): number {
  return Math.max(MIN_PART_SIZE, Math.ceil(fileSize / MAX_PARTS / MIB) * MIB);
}
