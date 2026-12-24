import { spawn } from "node:child_process";
import { bddDir, stackEnv } from "../support/stack.js";

const rawArgs = process.argv.slice(2);
const cucumberArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

const child = spawn(
  "pnpm",
  ["exec", "cucumber-js", "--config", "cucumber.mjs", ...cucumberArgs],
  {
    cwd: bddDir,
    stdio: "inherit",
    env: {
      ...stackEnv(),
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
