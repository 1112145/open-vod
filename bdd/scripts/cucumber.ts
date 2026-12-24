import { spawn } from "node:child_process";
import { bddDir } from "../support/stack.js";

const rawArgs = process.argv.slice(2);
/** What the caller wrote after the name of the script. */
export const cucumberArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

/** Runs the scenarios that `cucumberArgs` selects, and returns the exit code. */
export function runCucumber(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((done, reject) => {
    const child = spawn("pnpm", ["exec", "cucumber-js", "--config", "cucumber.mjs", ...cucumberArgs], {
      cwd: bddDir,
      stdio: "inherit",
      env: {
        ...env,
        NODE_OPTIONS: [env.NODE_OPTIONS, "--import tsx", "--conditions=development"]
          .filter(Boolean)
          .join(" "),
      },
    });
    child.on("error", reject);
    child.on("exit", (code) => done(code ?? 1));
  });
}
