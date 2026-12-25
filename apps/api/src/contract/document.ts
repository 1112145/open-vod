import { z } from "zod";
import { type Access, type Operation, operations } from "./operations.js";
import { ErrorInfo, WebhookEvent } from "./schemas.js";

/** As much of JSON Schema as the schemas of the API need. */
export interface JsonSchema {
  $ref?: string;
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  allOf?: JsonSchema[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  [keyword: string]: unknown;
}

interface Content {
  description?: string;
  required?: boolean;
  content?: Record<string, { schema: JsonSchema }>;
}

export interface Parameter {
  name: string;
  in: "path" | "query";
  required: boolean;
  description?: string;
  schema: JsonSchema;
}

export interface DocumentedOperation {
  operationId: string;
  tags: string[];
  summary: string;
  description?: string;
  security: Record<string, string[]>[];
  parameters?: Parameter[];
  requestBody?: Content;
  responses: Record<string, Content>;
  /** Who may call it. */
  "x-access": Access;
  /** The property of the answer that the SDK returns, instead of the whole answer. */
  "x-sdk-returns"?: string;
  "x-sdk-skip"?: true;
}

export interface OpenApiDocument {
  openapi: string;
  info: Record<string, unknown>;
  tags: { name: string; description: string }[];
  paths: Record<string, Record<string, DocumentedOperation>>;
  webhooks: Record<string, unknown>;
  components: { schemas: Record<string, JsonSchema>; securitySchemes: Record<string, unknown> };
}

const TAGS: Record<string, [name: string, description: string]> = {
  videos: ["Videos", "Videos, their captions and how they are processed."],
  uploads: ["Uploads", "Files go straight to the storage, in parts."],
  playbackSessions: ["Playback sessions", "For native apps and other players."],
  collections: ["Collections", "Folders for videos."],
  library: ["Library", "Settings, embed secrets and the webhook of the library you work in."],
  libraries: ["Libraries", "All libraries of the instance."],
  apiKeys: ["API keys", "Keys for programs. Each belongs to one library."],
  users: ["People", "Who may sign in, and what they may do."],
  instance: ["Instance", "What owners decide for all libraries."],
  auditLog: ["Audit log", "Who did what, when and from which address."],
  auth: ["Sign-in", "For the dashboard. Programs should use API keys."],
  _about: ["About", "The version of the instance and this document."],
  _browser: ["Sign-in at a provider", "Addresses that a browser opens."],
  _player: ["Playback", "What the player uses. No API key is needed, and no answer may be cached."],
};

const SECURITY: Record<Access, Record<string, string[]>[]> = {
  anyone: [],
  viewer: [],
  person: [{ session: [] }],
  playback: [{ apiKey: [] }, { session: [] }],
  editor: [{ apiKey: [] }, { session: [] }],
  owner: [{ session: [] }],
};

/** Turns Zod schemas into JSON schemas that share their named parts. */
class Components {
  readonly schemas: Record<string, JsonSchema> = {};

  /** `input` is what the API accepts, `output` what it sends. */
  convert(schema: z.ZodType, io: "input" | "output"): JsonSchema {
    // Inside of another object, so that a schema with a name becomes a reference as well.
    const { $defs = {}, properties } = z.toJSONSchema(z.object({ it: schema }), {
      io,
      target: "draft-2020-12",
    }) as JsonSchema & { $defs?: Record<string, JsonSchema> };
    for (const [name, definition] of Object.entries($defs)) {
      const { id: _id, ...clean } = this.clean(definition);
      const known = this.schemas[name];
      if (known && JSON.stringify(known) !== JSON.stringify(clean)) {
        throw new Error(`"${name}" is not the same in requests and in answers. Use two names`);
      }
      this.schemas[name] = clean;
    }
    return this.clean(properties!.it!);
  }

  private clean<T>(value: T): T {
    if (Array.isArray(value)) return value.map((item) => this.clean(item)) as T;
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        // Later versions may add properties, so programs must not refuse them.
        .filter(([key, item]) => !(key === "additionalProperties" && item === false))
        // The format says the same, and can be read.
        .filter(([key]) => !(key === "pattern" && "format" in value))
        .map(([key, item]) => [
          key,
          key === "$ref" ? String(item).replace("#/$defs/", "#/components/schemas/") : this.clean(item),
        ]),
    ) as T;
  }
}

function describe(
  id: string,
  group: string,
  operation: Operation,
  components: Components,
): DocumentedOperation {
  const { path, query, body, bodyTypes, answer, answerType, returns } = operation;
  const parameters: Parameter[] = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name: name!,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  if (query) {
    const probe = new Components();
    const converted = probe.convert(query, "input");
    const name = converted.$ref?.split("/").at(-1);
    const { properties = {}, required = [] } = name ? probe.schemas[name]! : converted;
    // The SDK has a type for the whole query.
    if (name) components.convert(query, "input");
    else for (const part of Object.values(query.shape)) components.convert(part as z.ZodType, "input");
    for (const [key, { description, ...schema }] of Object.entries(properties)) {
      parameters.push({
        name: key,
        in: "query",
        required: required.includes(key),
        ...(description ? { description } : {}),
        schema,
      });
    }
  }

  const file: JsonSchema = {};
  const requestBody: Content | undefined = body
    ? {
        required: !operation.bodyOptional,
        content: { "application/json": { schema: components.convert(body, "input") } },
      }
    : bodyTypes && {
        required: true,
        content: Object.fromEntries(bodyTypes.map((type) => [type, { schema: file }])),
      };

  const status = operation.status ?? (answer || answerType ? 200 : 204);
  const success: Content = answer
    ? {
        description: "Done",
        content: { "application/json": { schema: components.convert(answer, "output") } },
      }
    : answerType
      ? { description: "Done", content: { [answerType]: { schema: file } } }
      : { description: status === 302 ? "Go on there" : "Done" };

  return {
    operationId: id,
    tags: [TAGS[group]![0]],
    summary: operation.summary,
    ...(operation.description ? { description: operation.description } : {}),
    security: SECURITY[operation.access],
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: {
      [status]: success,
      default: {
        description: "Refused",
        content: {
          "application/json": { schema: components.convert(z.object({ error: ErrorInfo }), "output") },
        },
      },
    },
    "x-access": operation.access,
    ...(returns ? { "x-sdk-returns": returns } : {}),
    ...(group.startsWith("_") ? { "x-sdk-skip": true as const } : {}),
  };
}

/** The OpenAPI 3.1 document of the API. */
export function createOpenApiDocument(version: string): OpenApiDocument {
  const components = new Components();
  const paths: OpenApiDocument["paths"] = {};
  for (const [group, methods] of Object.entries(operations)) {
    for (const [name, operation] of Object.entries(methods)) {
      const id = `${group.replace(/^_/, "")}.${name}`;
      (paths[operation.path] ??= {})[operation.method] = describe(id, group, operation, components);
    }
  }
  const event = components.convert(WebhookEvent, "output");
  return {
    openapi: "3.1.0",
    info: {
      title: "open-vod",
      version,
      description:
        "Upload videos, manage them and let viewers play them. The guide is in docs/api.md.",
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
    },
    tags: Object.values(TAGS).map(([name, description]) => ({ name, description })),
    paths,
    webhooks: {
      video: {
        post: {
          operationId: "webhook.video",
          summary: "Something happened to a video",
          description: "Signed as in Standard Webhooks. See docs/webhooks.md.",
          requestBody: { required: true, content: { "application/json": { schema: event } } },
          responses: { "2XX": { description: "Received" } },
        },
      },
    },
    components: {
      schemas: Object.fromEntries(
        Object.entries(components.schemas).sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description: "An API key, or an access token of your identity provider.",
        },
        session: {
          type: "apiKey",
          in: "cookie",
          name: "ovod_session",
          description: "The session of someone who signed in to the dashboard.",
        },
      },
    },
  };
}
