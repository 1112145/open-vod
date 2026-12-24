import {
  acceptInvitation,
  AuthError,
  createUserSession,
  findUsableLink,
  findUserById,
  hasUsers,
  LOCAL_PROVIDER,
  resetPassword,
  resolveExternalUser,
  revokeSession,
  setUserPassword,
  signInWithPassword,
  unwrapKey,
  useOneTimeSignInLink,
  type UserRow,
  verifyPassword,
  withTransaction,
  wrapKey,
} from "@open-vod/core";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { clientIp } from "../client-ip.js";
import { ApiError, readBody } from "../http.js";
import { clearSessionCookie, requireUser, setSessionCookie } from "../principal.js";
import { userResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const SIGN_IN_STATE_COOKIE = "ovod_sign_in";
const SIGN_IN_STATE_AAD = "sign-in-state";
const SIGN_IN_STATE_TTL_SECONDS = 600;
const SIGN_IN_STATE_PATH = "/v1/auth/providers";

const SignInStateSchema = z.object({
  provider: z.string(),
  returnTo: z.string(),
  expiresAt: z.number(),
  state: z.record(z.string(), z.string()),
});

/** Only paths inside the dashboard, so a link cannot send people elsewhere after sign-in. */
function safeReturnPath(raw: string | undefined): string {
  return raw && /^\/(?![/\\])/.test(raw) ? raw : "/";
}

export function createAuthRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, auth, authDrivers, masterKey, trustedProxies } = services;
  const routes = new Hono<ApiHonoEnv>();

  const startSession = async (
    c: Context<ApiHonoEnv>,
    user: UserRow,
    provider: string,
    identityId?: string,
  ): Promise<void> => {
    const { token, session } = await createUserSession(pool, {
      userId: user.id,
      provider,
      identityId,
      ipAddress: clientIp(c, trustedProxies),
      userAgent: c.req.header("user-agent"),
      maxAgeSeconds: env.SESSION_MAX_AGE,
    });
    setSessionCookie(c, token, session);
  };

  const requireLocalSignIn = (): void => {
    if (!auth.localEnabled) {
      throw new AuthError(
        "provider_disabled",
        "Sign-in with an email and password is turned off on this instance",
      );
    }
  };

  routes.get("/providers", async (c) => {
    return c.json({
      local: auth.localEnabled,
      providers: auth.external.map((provider) => ({
        name: provider.name,
        driver: provider.driver,
        label: provider.label,
        icon: provider.icon,
        signInUrl: `/v1/auth/providers/${provider.name}/login`,
      })),
      needsFirstOwner: !(await hasUsers(pool)),
      firstOwnerFromProvider: auth.external.some((provider) =>
        Object.values(provider.roleMapping ?? {}).includes("owner"),
      ),
    });
  });

  routes.post("/sign-in", async (c) => {
    requireLocalSignIn();
    const body = await readBody(
      c,
      z.object({ email: z.string().max(320), password: z.string().max(1000) }),
    );
    const user = await signInWithPassword(pool, {
      ...body,
      ipAddress: clientIp(c, trustedProxies),
    });
    await startSession(c, user, LOCAL_PROVIDER);
    return c.json({ user: userResource(user) });
  });

  routes.post("/sign-out", async (c) => {
    const principal = c.get("principal");
    if (principal?.type === "user") {
      await revokeSession(pool, principal.sessionId);
    }
    clearSessionCookie(c);
    return c.body(null, 204);
  });

  routes.get("/session", async (c) => {
    const principal = requireUser(c);
    const user = await findUserById(pool, principal.userId);
    if (!user) {
      throw new ApiError(401, "unauthenticated", "Sign in or send an API key");
    }
    return c.json({ user: userResource(user) });
  });

  routes.post("/password", async (c) => {
    requireLocalSignIn();
    const principal = requireUser(c);
    const body = await readBody(
      c,
      z.object({ currentPassword: z.string().max(1000), newPassword: z.string().max(1000) }),
    );
    const user = await findUserById(pool, principal.userId);
    if (!user?.password_hash) {
      throw new ApiError(409, "no_password", "You do not sign in with a password");
    }
    if (!(await verifyPassword(user.password_hash, body.currentPassword))) {
      throw new ApiError(400, "wrong_password", "The current password is not right");
    }
    await setUserPassword(pool, user.id, body.newPassword, principal.sessionId);
    return c.body(null, 204);
  });

  // Links from an owner or the CLI. The dashboard sends the token in the body, never in a URL.
  routes.post("/links/inspect", async (c) => {
    const { token } = await readBody(c, z.object({ token: z.string().min(1).max(200) }));
    const link = await findUsableLink(pool, token);
    if (!link) {
      throw new AuthError("invalid_link", "This link has expired or was already used");
    }
    return c.json({
      kind: link.kind,
      email: link.email,
      role: link.role,
      expiresAt: link.expires_at.toISOString(),
    });
  });

  routes.post("/invitations/accept", async (c) => {
    requireLocalSignIn();
    const body = await readBody(
      c,
      z.object({
        token: z.string().min(1).max(200),
        password: z.string().max(1000),
        name: z.string().trim().max(200).optional(),
      }),
    );
    const user = await withTransaction(pool, (tx) => acceptInvitation(tx, body));
    await startSession(c, user, LOCAL_PROVIDER);
    return c.json({ user: userResource(user) }, 201);
  });

  routes.post("/reset-password", async (c) => {
    requireLocalSignIn();
    const body = await readBody(
      c,
      z.object({ token: z.string().min(1).max(200), password: z.string().max(1000) }),
    );
    const user = await withTransaction(pool, (tx) => resetPassword(tx, body));
    await startSession(c, user, LOCAL_PROVIDER);
    return c.json({ user: userResource(user) });
  });

  // Works even with local sign-in turned off: it is the way in when the provider is down.
  routes.post("/one-time-sign-in", async (c) => {
    const { token } = await readBody(c, z.object({ token: z.string().min(1).max(200) }));
    const user = await withTransaction(pool, (tx) => useOneTimeSignInLink(tx, token));
    await startSession(c, user, "one_time_link");
    return c.json({ user: userResource(user) });
  });

  const callbackUrl = (name: string): string =>
    `${env.PUBLIC_DASHBOARD_URL}/v1/auth/providers/${name}/callback`;

  const signInPageUrl = (provider: string, code: string): string =>
    `${env.PUBLIC_DASHBOARD_URL}/sign-in?${new URLSearchParams({ error: code, provider })}`;

  const logSignInFailure = (provider: string, error: unknown): void => {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "provider_sign_in_failed",
        provider,
        code: error instanceof AuthError ? error.code : "sign_in_failed",
        error: error instanceof Error ? error.message : String(error),
        cause:
          error instanceof Error && error.cause instanceof Error ? error.cause.message : undefined,
      }),
    );
  };

  routes.get("/providers/:name/login", async (c) => {
    const name = c.req.param("name");
    const driver = authDrivers.get(name);
    if (!driver) {
      throw new ApiError(404, "provider_not_found", "This sign-in provider is not configured");
    }
    try {
      const redirect = await driver.beginSignIn({ callbackUrl: callbackUrl(name) });
      const state: z.infer<typeof SignInStateSchema> = {
        provider: name,
        returnTo: safeReturnPath(c.req.query("returnTo")),
        expiresAt: Date.now() + SIGN_IN_STATE_TTL_SECONDS * 1000,
        state: redirect.state,
      };
      setCookie(
        c,
        SIGN_IN_STATE_COOKIE,
        wrapKey(Buffer.from(JSON.stringify(state), "utf8"), SIGN_IN_STATE_AAD, masterKey),
        {
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
          path: SIGN_IN_STATE_PATH,
          maxAge: SIGN_IN_STATE_TTL_SECONDS,
        },
      );
      return c.redirect(redirect.url);
    } catch (error) {
      logSignInFailure(name, error);
      return c.redirect(signInPageUrl(name, "provider_unavailable"));
    }
  });

  const readSignInState = (
    c: Context<ApiHonoEnv>,
    provider: string,
  ): z.infer<typeof SignInStateSchema> => {
    const cookie = getCookie(c, SIGN_IN_STATE_COOKIE);
    deleteCookie(c, SIGN_IN_STATE_COOKIE, { path: SIGN_IN_STATE_PATH, secure: true });
    try {
      const saved = SignInStateSchema.parse(
        JSON.parse(unwrapKey(cookie ?? "", SIGN_IN_STATE_AAD, masterKey).toString("utf8")),
      );
      if (saved.provider === provider && saved.expiresAt > Date.now()) return saved;
    } catch {
      // Missing, damaged or made up: all mean that this browser did not start this sign-in.
    }
    throw new AuthError("sign_in_failed", "The sign-in took too long. Try again");
  };

  routes.get("/providers/:name/callback", async (c) => {
    const name = c.req.param("name");
    const driver = authDrivers.get(name);
    if (!driver) {
      throw new ApiError(404, "provider_not_found", "This sign-in provider is not configured");
    }
    try {
      const saved = readSignInState(c, name);
      const identity = await driver.completeSignIn({
        currentUrl: new URL(c.req.url),
        callbackUrl: callbackUrl(name),
        state: saved.state,
      });
      const { user, identityId } = await withTransaction(pool, (tx) =>
        resolveExternalUser(tx, driver.settings, identity),
      );
      await startSession(c, user, name, identityId);
      return c.redirect(`${env.PUBLIC_DASHBOARD_URL}${saved.returnTo}`);
    } catch (error) {
      logSignInFailure(name, error);
      return c.redirect(
        signInPageUrl(name, error instanceof AuthError ? error.code : "sign_in_failed"),
      );
    }
  });

  return routes;
}
