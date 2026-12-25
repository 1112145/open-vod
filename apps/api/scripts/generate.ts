import { writeFile } from "node:fs/promises";
import { generatedFiles } from "./generated.js";

for (const { path, content } of generatedFiles()) {
  await writeFile(path, content);
  console.log(path);
}
