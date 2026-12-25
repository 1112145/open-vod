import type { JsonSchema, OpenApiDocument, Parameter } from "../src/contract/document.js";

const WHO: Record<string, string> = {
  anyone: "Anyone",
  viewer: "Viewers, with a token",
  person: "Signed-in people",
  playback: "Editors, API keys of both kinds",
  editor: "Editors, API keys with full access",
  owner: "Signed-in owners",
};

const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The type of a schema in words, with links to named ones. */
function words(schema: JsonSchema): string {
  if (schema.$ref) {
    const name = schema.$ref.split("/").at(-1)!;
    return `[${name}](#${name.toLowerCase()})`;
  }
  if (schema.allOf?.length === 1) return words(schema.allOf[0]!);
  if (schema.const !== undefined) return `\`${JSON.stringify(schema.const)}\``;
  if (schema.enum) return schema.enum.map((value) => `\`${String(value)}\``).join(", ");
  if (schema.anyOf) return [...new Set(schema.anyOf.map(words))].join(" or ");
  if (Array.isArray(schema.type)) return schema.type.join(" or ");
  if (schema.type === "array") return `list of ${words(schema.items ?? {})}`;
  if (schema.type === "object") {
    if (schema.properties) {
      return `{ ${Object.entries(schema.properties)
        .map(([name, property]) => `${name}: ${words(property)}`)
        .join("; ")} }`;
    }
    const values = schema.additionalProperties;
    return typeof values === "object" && Object.keys(values).length > 0
      ? `object of ${words(values)}`
      : "object";
  }
  if (schema.format === "uuid") return "UUID";
  if (schema.format === "date-time") return "time";
  return schema.type ?? "anything";
}

function limits(schema: JsonSchema): string {
  const { minimum, maximum, minLength, maxLength, minItems, maxItems } = schema as Record<
    string,
    number | undefined
  >;
  // Zod adds the largest safe integer to every whole number.
  const upper = maximum === Number.MAX_SAFE_INTEGER ? undefined : maximum;
  const range = (min: number | undefined, max: number | undefined, unit: string): string[] => {
    if (min !== undefined && max !== undefined) return [`${min} to ${max}${unit}`];
    if (max !== undefined) return [`At most ${max}${unit}`];
    return min ? [`At least ${min}${unit}`] : [];
  };
  const parts = [
    ...range(minimum, upper, ""),
    ...range(minLength, maxLength, " characters"),
    ...range(minItems, maxItems, " entries"),
  ];
  const { default: fallback } = schema;
  if (fallback !== undefined && typeof fallback !== "object" && fallback !== "") {
    parts.push(`\`${String(fallback)}\` by default`);
  }
  return parts.map((part) => `${part}.`).join(" ");
}

const row = (name: string, isRequired: boolean, schema: JsonSchema, description = ""): string =>
  `| \`${name}\`${isRequired ? "" : " (optional)"} | ${cell(words(schema))} | ${cell(
    [description, limits(schema)].filter(Boolean).join(" "),
  )} |`;

function parameterTable(parameters: Parameter[]): string[] {
  if (parameters.length === 0) return [];
  return [
    "| Query | Type | |",
    "| --- | --- | --- |",
    ...parameters.map(({ name, required, schema, description }) =>
      row(name, required, schema, description),
    ),
    "",
  ];
}

/** The reference as a Markdown page. */
export function generateReference(document: OpenApiDocument): string {
  const lines = [
    "<!-- Generated from the OpenAPI document of the API by `pnpm generate`. Do not edit. -->",
    "",
    "# API reference",
    "",
    "Every request the API knows and every type in it. [The guide](api.md) explains how to sign in, how uploads work and what the error codes mean.",
    "",
    "The same as an OpenAPI 3.1 document, for tools: [`openapi.json`](openapi.json), or `GET /v1/openapi.json` of your own instance.",
    "",
    "Programs must ignore properties they do not know, because later versions may add some.",
    "",
  ];
  for (const tag of document.tags) {
    lines.push(`## ${tag.name}`, "", tag.description, "");
    for (const [path, verbs] of Object.entries(document.paths)) {
      for (const [verb, operation] of Object.entries(verbs)) {
        if (operation.tags[0] !== tag.name) continue;
        lines.push(`### \`${verb.toUpperCase()} ${path}\``, "", `${operation.summary}.`);
        if (operation.description) lines.push("", operation.description);
        lines.push("", `- Who: ${WHO[operation["x-access"]]}`);
        const { requestBody } = operation;
        if (requestBody) {
          const json = requestBody.content!["application/json"];
          const what = json
            ? words(json.schema)
            : Object.keys(requestBody.content!)
                .map((type) => `\`${type}\``)
                .join(", ");
          lines.push(`- Body${requestBody.required ? "" : " (optional)"}: ${what}`);
        }
        const [status, success] = Object.entries(operation.responses).find(
          ([key]) => key !== "default",
        )!;
        const [type, answer] = Object.entries(success.content ?? {})[0] ?? [];
        const isJson = type === "application/json";
        lines.push(
          `- Answer: ${status}${answer ? `, ${isJson ? words(answer.schema) : `\`${type}\``}` : ""}`,
        );
        if (!operation["x-sdk-skip"]) lines.push(`- SDK: \`client.${operation.operationId}()\``);
        lines.push("");
        lines.push(
          ...parameterTable((operation.parameters ?? []).filter((item) => item.in === "query")),
        );
      }
    }
  }
  lines.push("## Types", "");
  for (const [name, schema] of Object.entries(document.components.schemas)) {
    lines.push(`### ${name}`, "");
    if (schema.description) lines.push(schema.description, "");
    if (schema.properties) {
      lines.push("| Property | Type | |", "| --- | --- | --- |");
      for (const [key, { description, ...property }] of Object.entries(schema.properties)) {
        lines.push(row(key, schema.required?.includes(key) ?? false, property, description));
      }
    } else {
      lines.push(words(schema));
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
