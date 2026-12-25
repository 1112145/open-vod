import { fileURLToPath } from "node:url";
import { createOpenApiDocument } from "../src/contract/document.js";
import { API_VERSION } from "../src/version.js";
import { generateReference } from "./reference.js";
import { generateMethods, generateTypes } from "./sdk.js";

const root = new URL("../../../", import.meta.url);

/** The files that follow from the contract, with what belongs into them. */
export function generatedFiles(): { path: string; content: string }[] {
  const document = createOpenApiDocument(API_VERSION);
  const files = {
    "docs/openapi.json": `${JSON.stringify(document, null, 2)}\n`,
    "docs/api-reference.md": generateReference(document),
    "packages/sdk-js/src/types.ts": generateTypes(document),
    "packages/sdk-js/src/operations.ts": generateMethods(document),
  };
  return Object.entries(files).map(([path, content]) => ({
    path: fileURLToPath(new URL(path, root)),
    content,
  }));
}
