import { stackEnv } from "../support/stack.js";
import { runCucumber } from "./cucumber.js";

process.exit(await runCucumber(stackEnv()));
