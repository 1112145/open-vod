import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const bddDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rawArgs = process.argv.slice(2);
const cucumberArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

const child = spawn(
  "pnpm",
  ["exec", "cucumber-js", "--config", "cucumber.mjs", ...cucumberArgs],
  {
    cwd: bddDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import tsx", "--conditions=development"]
        .filter(Boolean)
        .join(" "),
    },
  },
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
