import {
  API_KEY_PREFIX,
  type ApiKeyRow,
  canInInstance,
  canInLibrary,
  findDefaultLibrary,
  findLibrary,
  findLibraryBySlug,
  getLibraryRoles,
  hashToken,
  recheckProviderSession,
  revokeSession,
  type LibraryResource,
  type LibraryRow,
  listLibraries,
  type PolicyAction,
  type Principal,
  type QueryExecutor,
  resolveUserSession,
  roleInLibrary,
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

/** A program with an access token of an identity provider counts like an API key. */
async function identifyByApiToken(
  { pool, auth, authDrivers }: ApiServices,
  token: string,
): Promise<Principal | null> {
  for (const settings of auth.external) {
    if (settings.driver !== "openid" || !settings.api) continue;
    const claims = await authDrivers.get(settings.name)?.verifyApiToken?.(token);
    if (!claims) continue;
    const name = `${settings.name}: ${claims.subject}`;
    if (!claims.scope) {
      throw new ApiError(
        403,
        "forbidden",
        `The claim "${settings.api.scopeClaim}" of this access token gives no access`,
      );
    }
    const slug = settings.api.library;
    const library = slug ? await findLibraryBySlug(pool, slug) : await findDefaultLibrary(pool);
    if (!library) throw libraryNotFound(slug ?? undefined);
    return { type: "api_key", apiKeyId: null, name, libraryId: library.id, scope: claims.scope };
  }
  return null;
}

/**
 * Works out who is asking: an API key or a provider's access token in the Authorization header, or a dashboard session cookie.
 * Browsers attach the cookie to requests from any site, so requests that change something are only
 * accepted from the dashboard's own origin.
 */
export function identifyPrincipal(services: ApiServices): MiddlewareHandler<ApiHonoEnv> {
  const { env, pool, authDrivers, masterKey } = services;
  const dashboardOrigin = new URL(env.PUBLIC_DASHBOARD_URL).origin;

  const isStillWelcome = async (session: UserSessionRow): Promise<boolean> => {
    const driver = authDrivers.get(session.provider);
    if (!session.refresh_token_wrapped || !driver?.refresh) return true;
    const isWelcome = await recheckProviderSession(
      pool,
      session,
      (refreshToken) => driver.refresh!(refreshToken),
      { intervalSeconds: env.AUTH_RECHECK_INTERVAL, masterKey },
    );
    if (!isWelcome) await revokeSession(pool, session.id);
    return isWelcome;
  };

  return async (c, next) => {
    c.set("principal", null);

    const authorization = c.req.header("authorization");
    if (authorization !== undefined) {
      const key = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
      if (key && !key.startsWith(API_KEY_PREFIX)) {
        const principal = await identifyByApiToken(services, key);
        if (principal) {
          c.set("principal", principal);
          await next();
          return;
        }
      }
      const row = key?.startsWith(API_KEY_PREFIX) ? await findApiKey(pool, key) : null;
      if (!row) {
        throw new ApiError(401, "invalid_api_key", "This API key does not exist or was revoked");
      }
      c.set("principal", {
        type: "api_key",
        apiKeyId: row.id,
        name: row.name,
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
      if (live && (await isStillWelcome(live.session))) {
        c.set("principal", {
          type: "user",
          userId: live.user.id,
          email: live.user.email,
          role: live.user.role,
          libraryRoles: await getLibraryRoles(pool, live.user.id),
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

function refuse(principal: Principal, role?: string): never {
  throw new ApiError(
    403,
    "forbidden",
    principal.type === "api_key"
      ? `An API key with the scope "${principal.scope}" may not do this`
      : `The role "${role ?? principal.role}" may not do this`,
  );
}

/** For what belongs to the whole instance: people, settings and the libraries themselves. */
export function requireInstanceOwner(c: Context<ApiHonoEnv>): Principal {
  const principal = requirePrincipal(c);
  return canInInstance(principal) ? principal : refuse(principal);
}

/** Names the library to work in. API keys need no name: each belongs to one library. */
const LIBRARY_HEADER = "Open-Vod-Library";

/** The libraries a person may work in, oldest first. */
async function librariesOf(
  db: QueryExecutor,
  principal: Extract<Principal, { type: "user" }>,
): Promise<LibraryRow[]> {
  const libraries = await listLibraries(db);
  return libraries.filter((library) => roleInLibrary(principal, library.id) !== null);
}

export async function visibleLibraries(
  c: Context<ApiHonoEnv>,
  db: QueryExecutor,
): Promise<LibraryRow[]> {
  const principal = requirePrincipal(c);
  return principal.type === "user"
    ? librariesOf(db, principal)
    : [await requireLibrary(c, db, "read", "library")];
}

/**
 * Checks that the caller may do this, and returns the library the request works in: the one named
 * in the header, else the API key's own, or for people the oldest library that they may see.
 */
export async function requireLibrary(
  c: Context<ApiHonoEnv>,
  db: QueryExecutor,
  action: PolicyAction,
  resource: LibraryResource,
): Promise<LibraryRow> {
  const principal = requirePrincipal(c);
  const slug = c.req.header(LIBRARY_HEADER);

  if (principal.type === "api_key") {
    if (!canInLibrary(principal, action, resource, principal.libraryId)) refuse(principal);
    const library = await findLibrary(db, principal.libraryId);
    if (!library || (slug !== undefined && slug !== library.slug)) throw libraryNotFound(slug);
    return library;
  }

  const library =
    slug !== undefined
      ? await findLibraryBySlug(db, slug)
      : ((await librariesOf(db, principal))[0] ?? null);
  const role = library && roleInLibrary(principal, library.id);
  // People do not learn whether a library exists that they may not see. Neither do API keys.
  if (!library || !role) throw libraryNotFound(slug);
  if (!canInLibrary(principal, action, resource, library.id)) refuse(principal, role);
  return library;
}

function libraryNotFound(slug: string | undefined): ApiError {
  return new ApiError(
    404,
    "library_not_found",
    slug !== undefined ? `There is no library "${slug}"` : "There is no library for you yet",
  );
}
