import {
  API_KEY_PREFIX,
  type ApiKeyRow,
  can,
  findDefaultLibrary,
  hashToken,
  type LibraryRow,
  type PolicyAction,
  type PolicyResource,
  type Principal,
  type QueryExecutor,
  resolveUserSession,
  type UserSessionRow,
} from "@open-vod/core";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { ApiError } from "./http.js";
import type { ApiHonoEnv, ApiServices } from "./services.js";

export const SESSION_COOKIE = "ovod_session";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function setSessionCookie(c: Context, token: string, session: UserSessionRow): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    expires: session.expires_at,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

async function findApiKey(db: QueryExecutor, key: string): Promise<ApiKeyRow | null> {
  const res = await db.query<ApiKeyRow>(
    `SELECT * FROM api_keys
     WHERE key_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [hashToken(key)],
  );
  const row = res.rows[0];
  if (row) {
    await db.query(
      `UPDATE api_keys SET last_used_at = now()
       WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
      [row.id],
    );
  }
  return row ?? null;
}

/**
 * Works out who is asking: an API key in the Authorization header, or a dashboard session cookie.
 * Browsers attach the cookie to requests from any site, so requests that change something are only
 * accepted from the dashboard's own origin.
 */
export function identifyPrincipal(services: ApiServices): MiddlewareHandler<ApiHonoEnv> {
  const { env, pool } = services;
  const dashboardOrigin = new URL(env.PUBLIC_DASHBOARD_URL).origin;

  return async (c, next) => {
    c.set("principal", null);

    const authorization = c.req.header("authorization");
    if (authorization !== undefined) {
      const key = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
      const row = key?.startsWith(API_KEY_PREFIX) ? await findApiKey(pool, key) : null;
      if (!row) {
        throw new ApiError(401, "invalid_api_key", "This API key does not exist or was revoked");
      }
      c.set("principal", {
        type: "api_key",
        apiKeyId: row.id,
        libraryId: row.library_id,
        scope: row.scope,
      });
      await next();
      return;
    }

    // Also covers signing in, so another site cannot sign a visitor in to an attacker's account.
    const origin = c.req.header("origin");
    const token = getCookie(c, SESSION_COOKIE);
    if (!SAFE_METHODS.has(c.req.method)) {
      const mustProveOrigin = token !== undefined;
      if (origin === undefined ? mustProveOrigin : origin !== dashboardOrigin) {
        throw new ApiError(
          403,
          "origin_not_allowed",
          "Requests with a session cookie are only accepted from the dashboard",
        );
      }
    }

    if (token) {
      const live = await resolveUserSession(pool, token, {
        idleTimeoutSeconds: env.SESSION_IDLE_TIMEOUT,
        maxAgeSeconds: env.SESSION_MAX_AGE,
      });
      if (live) {
        c.set("principal", {
          type: "user",
          userId: live.user.id,
          email: live.user.email,
          role: live.user.role,
          sessionId: live.session.id,
        });
      } else {
        clearSessionCookie(c);
      }
    }
    await next();
  };
}

export function requirePrincipal(c: Context<ApiHonoEnv>): Principal {
  const principal = c.get("principal");
  if (!principal) {
    throw new ApiError(401, "unauthenticated", "Sign in or send an API key");
  }
  return principal;
}

export function requireUser(c: Context<ApiHonoEnv>): Extract<Principal, { type: "user" }> {
  const principal = requirePrincipal(c);
  if (principal.type !== "user") {
    throw new ApiError(403, "forbidden", "This needs a signed-in person, not an API key");
  }
  return principal;
}

export function requireCan(
  c: Context<ApiHonoEnv>,
  action: PolicyAction,
  resource: PolicyResource,
): Principal {
  const principal = requirePrincipal(c);
  if (!can(principal, action, resource)) {
    throw new ApiError(
      403,
      "forbidden",
      principal.type === "api_key"
        ? `An API key with the scope "${principal.scope}" may not do this`
        : `The role "${principal.role}" may not do this`,
    );
  }
  return principal;
}

/** The library a request works in: the API key's own, or the instance's library for people. */
export async function requireLibrary(
  db: QueryExecutor,
  principal: Principal,
): Promise<LibraryRow> {
  const library =
    principal.type === "api_key"
      ? (
          await db.query<LibraryRow>("SELECT * FROM libraries WHERE id = $1", [
            principal.libraryId,
          ])
        ).rows[0]
      : await findDefaultLibrary(db);
  if (!library) {
    throw new ApiError(404, "library_not_found", "This instance has no library yet");
  }
  return library;
}
