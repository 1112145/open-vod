import type {
  DocumentedOperation,
  JsonSchema,
  OpenApiDocument,
} from "../src/contract/document.js";

const HEADER = "// Generated from the OpenAPI document of the API by `pnpm generate`. Do not edit.\n";

const comment = (text: string | undefined, indent: string): string => {
  if (!text) return "";
  const lines = [""];
  for (const word of text.split(" ")) {
    const line = lines.at(-1)!;
    if (line && indent.length + line.length + word.length > 92) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines.length === 1
    ? `${indent}/** ${lines[0]} */\n`
    : `${indent}/**\n${lines.map((line) => `${indent} * ${line}\n`).join("")}${indent} */\n`;
};

const nameOf = (schema: JsonSchema): string => schema.$ref!.split("/").at(-1)!;
const isObject = (schema: JsonSchema): boolean => schema.type === "object" && !!schema.properties;

/** Object types of a union get the properties of the others as undefined, to tell them apart. */
function unionOfObjects(members: JsonSchema[], indent: string): string {
  const names = [...new Set(members.flatMap((member) => Object.keys(member.properties!)))];
  return members
    .map((member) => {
      const missing = names.filter((name) => !(name in member.properties!));
      return typeOf(member, indent, missing);
    })
    .join(" | ");
}

/** The TypeScript type of a schema. */
function typeOf(schema: JsonSchema, indent = "", missing: string[] = []): string {
  if (schema.$ref) return nameOf(schema);
  if (schema.allOf?.length === 1) return typeOf(schema.allOf[0]!, indent);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) {
    const values = schema.enum.map((value) => JSON.stringify(value));
    const line = values.join(" | ");
    return line.length < 80 ? line : values.map((value) => `\n${indent}  | ${value}`).join("");
  }
  if (schema.anyOf) {
    if (schema.anyOf.every(isObject)) return unionOfObjects(schema.anyOf, indent);
    return [...new Set(schema.anyOf.map((member) => typeOf(member, indent)))].join(" | ");
  }
  if (Array.isArray(schema.type)) {
    return schema.type.map((type) => typeOf({ ...schema, type }, indent)).join(" | ");
  }
  switch (schema.type) {
    case "string":
    case "boolean":
    case "null":
      return schema.type;
    case "number":
    case "integer":
      return "number";
    case "array": {
      const item = typeOf(schema.items ?? {}, indent);
      return /[ |]/.test(item) && !item.startsWith("{") ? `(${item})[]` : `${item}[]`;
    }
    case "object": {
      if (!schema.properties) {
        const values = schema.additionalProperties;
        return `Record<string, ${typeof values === "object" ? typeOf(values, indent) : "unknown"}>`;
      }
      const inner = `${indent}  `;
      const lines = Object.entries(schema.properties).map(([name, property]) => {
        const type = typeOf(property, inner);
        const isRequired = schema.required?.includes(name);
        return `${comment(property.description, inner)}${inner}${name}${isRequired ? `: ${type}` : `?: ${type} | undefined`};\n`;
      });
      for (const name of missing) lines.push(`${inner}${name}?: undefined;\n`);
      return lines.length > 0 ? `{\n${lines.join("")}${indent}}` : "Record<string, never>";
    }
    default:
      return "unknown";
  }
}

/** The types of everything the API reads and sends. */
export function generateTypes(document: OpenApiDocument): string {
  const types = Object.entries(document.components.schemas).map(([name, schema]) => {
    const type = typeOf(schema);
    const head = comment(schema.description, "");
    return isObject(schema)
      ? `${head}export interface ${name} ${type}\n`
      : `${head}export type ${name} =${type.startsWith("\n") ? "" : " "}${type};\n`;
  });
  return [HEADER, ...types].join("\n");
}

interface Method {
  group: string;
  name: string;
  verb: string;
  path: string;
  operation: DocumentedOperation;
}

function generateMethod({ name, verb, path, operation }: Method, document: OpenApiDocument): string {
  const parameters = operation.parameters ?? [];
  const inPath = parameters.filter((parameter) => parameter.in === "path");
  const args = inPath.map((parameter) => `${parameter.name}: string`);
  const options: string[] = [];

  if (parameters.some((parameter) => parameter.in === "query")) {
    // Every query has a name, which the operation itself does not tell.
    const names = parameters.filter(({ in: place }) => place === "query").map((p) => p.name);
    const type = Object.entries(document.components.schemas).find(
      ([, schema]) =>
        Object.keys(schema.properties ?? {}).join() === names.join() && isObject(schema),
    )?.[0];
    if (!type) throw new Error(`The query of ${operation.operationId} needs a schema with an id`);
    args.push(`query: ${type} = {}`);
    options.push("query: { ...query }");
  }
  const { requestBody } = operation;
  if (requestBody) {
    const json = requestBody.content!["application/json"];
    const type = json ? typeOf(json.schema) : "Blob";
    args.push(requestBody.required ? `body: ${type}` : `body: ${type} = {}`);
    options.push("body");
  }

  const success = Object.entries(operation.responses).find(([status]) => status !== "default")![1];
  const schema = success.content?.["application/json"]?.schema;
  const property = operation["x-sdk-returns"];
  const answer = !schema
    ? "void"
    : property
      ? `{ ${property}: ${typeOf(schema.properties![property]!)} }`
      : typeOf(schema, "      ");
  const url = inPath.length
    ? `\`${path.replace(/\{(\w+)\}/g, "${encodeURIComponent($1)}")}\``
    : `"${path}"`;
  const request = `request<${answer}>("${verb.toUpperCase()}", ${url}${options.length ? `, { ${options.join(", ")} }` : ""})`;
  const text = [`${operation.summary}.`, operation.description].filter(Boolean).join(" ");
  return `${comment(text, "      ")}      ${name}: ${
    property ? `async (${args.join(", ")}) => (await ${request}).${property}` : `(${args.join(", ")}) => ${request}`
  },\n`;
}

/** A function for each operation, in groups. */
export function generateMethods(document: OpenApiDocument): string {
  const groups = new Map<string, Method[]>();
  for (const [path, verbs] of Object.entries(document.paths)) {
    for (const [verb, operation] of Object.entries(verbs)) {
      if (operation["x-sdk-skip"]) continue;
      const [group, name] = operation.operationId.split(".") as [string, string];
      groups.set(group, [...(groups.get(group) ?? []), { group, name, verb, path, operation }]);
    }
  }
  const body = [...groups].map(
    ([group, methods]) =>
      `    ${group}: {\n${methods.map((method) => generateMethod(method, document)).join("")}    },\n`,
  );
  const code = body.join("");
  const used = Object.keys(document.components.schemas).filter((name) =>
    new RegExp(`\\b${name}\\b`).test(code.replace(/\/\*\*[\s\S]*?\*\//g, "")),
  );
  return `${HEADER}
import type {
${used.map((name) => `  ${name},\n`).join("")}} from "./types.js";

export type SendRequest = <T>(
  method: string,
  path: string,
  options?: { body?: unknown; query?: Record<string, string | number | undefined> },
) => Promise<T>;

/** Every operation of the /v1 API. */
export function createOperations(request: SendRequest) {
  return {
${code}  };
}
`;
}
