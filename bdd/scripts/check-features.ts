import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { generateMessages } from "@cucumber/gherkin";
import { SourceMediaType } from "@cucumber/messages";

const MILESTONE_TAG_RE = /^@v\d+\.\d+$/;
const FEATURES_DIR = new URL("../features", import.meta.url).pathname;

function collectFeatureFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFeatureFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".feature")) {
      files.push(fullPath);
    }
  }
  return files;
}

const files = collectFeatureFiles(FEATURES_DIR);
if (files.length === 0) {
  throw new Error(`No .feature files found in ${FEATURES_DIR}`);
}

let nextId = 0;
let scenarioCount = 0;
const errors: string[] = [];

for (const file of files) {
  const relPath = relative(process.cwd(), file);
  const content = readFileSync(file, "utf8");
  const envelopes = generateMessages(
    content,
    relPath,
    SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN,
    {
      includeSource: false,
      includeGherkinDocument: true,
      includePickles: true,
      newId: () => String(nextId++),
    },
  );

  for (const envelope of envelopes) {
    if (envelope.parseError) {
      const line = envelope.parseError.source.location?.line ?? "?";
      errors.push(`${relPath}:${line}: Gherkin parse error: ${envelope.parseError.message}`);
    }
    if (envelope.pickle) {
      scenarioCount += 1;
      const milestoneTags = envelope.pickle.tags
        .map((tag) => tag.name)
        .filter((name) => MILESTONE_TAG_RE.test(name));

      if (milestoneTags.length !== 1) {
        const line =
          envelope.pickle.location?.line ?? "?";
        errors.push(
          `${relPath}:${line}: Scenario "${envelope.pickle.name}" must carry exactly one milestone tag (@vX.Y), found ${milestoneTags.length} (${milestoneTags.join(", ") || "none"})`,
        );
      }
    }
  }
}

if (errors.length > 0) {
  console.error("Feature validation failed:\n" + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}

console.log(`Validated ${files.length} feature files (${scenarioCount} scenarios) successfully.`);
