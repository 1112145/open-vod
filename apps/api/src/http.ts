import {
  AuthError,
  type AuthErrorCode,
  LibraryError,
  ProcessingStateError,
} from "@open-vod/core";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";

/** An error with a stable code that clients can act on. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function notFound(what: string): ApiError {
  const code = `${what.toLowerCase().replaceAll(" ", "_")}_not_found`;
  return new ApiError(404, code, `This ${what} does not exist`);
}

const AUTH_ERROR_STATUS: Record<AuthErrorCode, ContentfulStatusCode> = {
  invalid_credentials: 401,
  too_many_attempts: 429,
  invalid_api_token: 401,
  invalid_code: 400,
  two_factor_enabled: 409,
  two_factor_not_set_up: 409,
  two_factor_required: 409,
  provider_disabled: 403,
  sign_in_failed: 401,
  no_role: 403,
  email_not_verified: 403,
  not_invited: 403,
  invalid_link: 410,
  password_too_short: 400,
  password_too_long: 400,
  email_taken: 409,
  last_owner: 409,
  role_managed_by_provider: 409,
};

/** Turns any thrown error into the JSON error body every endpoint uses. */
export function toErrorResponse(error: unknown, c: Context): Response {
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, message: error.message } }, error.status);
  }
  if (error instanceof AuthError) {
    return c.json(
      { error: { code: error.code, message: error.message } },
      AUTH_ERROR_STATUS[error.code],
    );
  }
  if (error instanceof LibraryError) {
    return c.json(
      { error: { code: error.code, message: error.message } },
      error.code === "invalid_slug" ? 400 : 409,
    );
  }
  if (error instanceof ProcessingStateError) {
    return c.json({ error: { code: error.code, message: error.message } }, 409);
  }
  console.error(
    JSON.stringify({
      level: "error",
      event: "request_failed",
      method: c.req.method,
      path: c.req.path,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    }),
  );
  return c.json(
    { error: { code: "internal_error", message: "Something went wrong on the server" } },
    500,
  );
}

function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ");
    throw new ApiError(400, "invalid_request", details);
  }
  return result.data;
}

export async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const text = await c.req.text();
  let json: unknown = {};
  if (text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiError(400, "invalid_request", "The request body is not valid JSON");
    }
  }
  return parseWith(schema, json);
}

export function readQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return parseWith(schema, c.req.query());
}

const UuidSchema = z.uuid();

/** Reads an ID from the path. Anything that is not an ID cannot exist, so it is a 404. */
export function readIdParam(c: Context, what: string, name = "id"): string {
  const parsed = UuidSchema.safeParse(c.req.param(name));
  if (!parsed.success) {
    throw notFound(what);
  }
  return parsed.data;
}
