import { readFileSync } from "node:fs";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

type Json = Record<string, unknown>;

/** Properties the document does not know are mistakes here, although clients must accept them. */
function strict(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strict);
  if (typeof value !== "object" || value === null) return value;
  const copy = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, strict(item)]),
  );
  const isObject = copy.type === "object" && typeof copy.properties === "object";
  return isObject ? { ...copy, additionalProperties: false } : copy;
}

const path = new URL("../../docs/openapi.json", import.meta.url);
export const openApiDocument = JSON.parse(readFileSync(path, "utf8")) as {
  paths: Record<string, Record<string, { responses: Record<string, Json> }>>;
};

const ajv = new Ajv2020({ strict: false });
addFormats.default(ajv);
ajv.addSchema({ $id: "api", ...(strict(openApiDocument) as Json) });

const operations = Object.entries(openApiDocument.paths).flatMap(([template, verbs]) =>
  Object.entries(verbs).map(([verb, { responses }]) => ({
    template,
    verb,
    pattern: new RegExp(`^${template.replaceAll(".", "\\.").replace(/\{\w+\}/g, "[^/]+")}$`),
    responses,
  })),
);
// "/v1/users/invitations/x" also looks like a longer template, so exact ones come first.
operations.sort((a, b) => a.template.split("{").length - b.template.split("{").length);

const validators = new Map<string, ValidateFunction>();
const escape = (part: string): string =>
  encodeURIComponent(part.replaceAll("~", "~0").replaceAll("/", "~1"));

/** Compares each answer with the OpenAPI document, so that no scenario can leave it behind. */
export function checkedFetch(fetchFn: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchFn(input, init);
    const url = input instanceof Request ? input.url : String(input);
    const { pathname } = new URL(url);
    const verb = (init?.method ?? "GET").toLowerCase();
    const operation = operations.find(
      (candidate) => candidate.verb === verb && candidate.pattern.test(pathname),
    );
    if (!operation) throw new Error(`The OpenAPI document has no ${verb} ${pathname}`);
    if (!response.headers.get("content-type")?.startsWith("application/json")) return response;

    const status = response.ok ? String(response.status) : "default";
    if (!operation.responses[status]) {
      throw new Error(`${verb} ${operation.template} is not documented to answer ${status}`);
    }
    const pointer = ["paths", operation.template, verb, "responses", status, "content", "application/json", "schema"];
    const ref = `api#/${pointer.map(escape).join("/")}`;
    const validate = validators.get(ref) ?? ajv.compile({ $ref: ref });
    validators.set(ref, validate);
    if (!validate(await response.clone().json())) {
      throw new Error(
        `${verb} ${pathname} (${response.status}) does not match the OpenAPI document: ${ajv.errorsText(validate.errors)}`,
      );
    }
    return response;
  };
}
