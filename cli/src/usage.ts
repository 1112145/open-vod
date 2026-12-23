import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

/** The command line was wrong. Printed without a stack trace, with a pointer to the help. */
export class UsageError extends Error {}

/** Like `parseArgs`, but explains mistakes and checks the number of positional arguments. */
export function readArgs<const T extends ParseArgsOptionsConfig>(
  args: string[],
  options: T,
  positionalNames: readonly string[],
) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const missing = positionalNames[parsed.positionals.length];
  if (missing) throw new UsageError(`Missing <${missing}>`);
  if (parsed.positionals.length > positionalNames.length) {
    throw new UsageError(`Unexpected argument "${parsed.positionals[positionalNames.length]}"`);
  }
  return parsed;
}
