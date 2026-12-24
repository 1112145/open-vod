import {
  acceptInvitation,
  type AuditActor,
  AuthError,
  beginTwoFactorSetup,
  buildLinkUrl,
  createEmailedResetLink,
  createTwoFactorTicket,
  createUserSession,
  type ExternalIdentity,
  type ExternalProviderSettings,
  enableTwoFactor,
  findUsableLink,
  findUserById,
  getInstanceSettings,
  hasUsers,
  hashToken,
  listLibraryRoles,
  LOCAL_PROVIDER,
  normalizeEmail,
  removeTwoFactor,
  renewRecoveryCodes,
  reserveAttempt,
  RESET_MAIL_IP_THROTTLE,
  RESET_MAIL_THROTTLE,
  resetPassword,
  readIdToken,
  resolveExternalUser,
  resolveTwoFactorTicket,
  revokeSession,
  revokeUserSessions,
  saveProviderTokens,
  secondStepFor,
  setUserPassword,
  signInWithPassword,
  unwrapKey,
  useOneTimeSignInLink,
  type UserRow,
  type UserSessionRow,
  verifyPassword,
  verifySecondFactor,
  withTransaction,
  wrapKey,
} from "@open-vod/core";
import type { SignInResult, User } from "@open-vod/sdk";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { auditRequest } from "../audit.js";
import { clientIp } from "../client-ip.js";
import { ApiError, readBody } from "../http.js";
import { readHeaderIdentity } from "../providers.js";
import { clearSessionCookie, requireUser, setSessionCookie } from "../principal.js";
import { describeAccess, libraryRolesResource, userResource } from "../resources.js";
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
  const { env, pool, auth, authDrivers, headerProviders, mailer, masterKey, trustedProxies } = services;
  const routes = new Hono<ApiHonoEnv>();

  const asActor = (user: UserRow): AuditActor => ({ type: "user", id: user.id, name: user.email });

  const startSession = async (
    c: Context<ApiHonoEnv>,
    user: UserRow,
    provider: string,
    {
      identityId,
      twoFactor,
      tokens,
    }: {
      identityId?: string;
      twoFactor?: string;
      /** Of the provider the person came from. */
      tokens?: Pick<ExternalIdentity, "idToken" | "refreshToken">;
    } = {},
  ): Promise<void> => {
    const { token, session } = await createUserSession(pool, {
      userId: user.id,
      provider,
      identityId,
      ipAddress: clientIp(c, trustedProxies),
      userAgent: c.req.header("user-agent"),
      maxAgeSeconds: env.SESSION_MAX_AGE,
    });
    if (tokens) await saveProviderTokens(pool, session.id, tokens, masterKey);
    await auditRequest(services, c, pool, {
      actor: asActor(user),
      action: "signed_in",
      details: { provider, ...(twoFactor && { twoFactor }) },
    });
    setSessionCookie(c, token, session);
  };

  /** Every way that proves a password ends here: signed in, or a ticket for the second step. */
  const afterPassword = async (c: Context<ApiHonoEnv>, user: UserRow): Promise<SignInResult> => {
    const step = secondStepFor(user, (await getInstanceSettings(pool)).requireTwoFactor);
    if (step !== "none") return { twoFactor: step, ticket: createTwoFactorTicket(user, masterKey) };
    await startSession(c, user, LOCAL_PROVIDER);
    return { user: await describeUser(user) };
  };

  const describeUser = async (user: UserRow): Promise<User> =>
    userResource(user, await listLibraryRoles(pool, user.id));

  const requireOwnPassword = async (
    userId: string,
    currentPassword: string,
  ): Promise<UserRow> => {
    const user = await findUserById(pool, userId);
    if (!user?.password_hash) {
      throw new ApiError(409, "no_password", "You do not sign in with a password");
    }
    if (!(await verifyPassword(user.password_hash, currentPassword))) {
      throw new ApiError(400, "wrong_password", "The current password is not right");
    }
    return user;
  };

  /** Where to sign out at the provider too. Signing out here works even when that is not known. */
  const providerSignOutUrl = async (session: UserSessionRow): Promise<string | null> => {
    const idToken = readIdToken(session, masterKey);
    const driver = authDrivers.get(session.provider);
    if (!idToken || !driver?.endSessionUrl) return null;
    try {
      return await driver.endSessionUrl({
        idToken,
        returnUrl: `${env.PUBLIC_DASHBOARD_URL}/sign-in`,
      });
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "provider_sign_out_failed",
          provider: session.provider,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return null;
    }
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
      passwordResetByEmail: auth.localEnabled && mailer !== null,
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
    }).catch(async (error: unknown) => {
      // Attempts beyond the limit are refused unseen, so nobody can flood the log with them.
      if (error instanceof AuthError && error.code === "invalid_credentials") {
        await auditRequest(services, c, pool, {
          actor: { type: "unknown", id: null, name: body.email.trim() || "Unknown" },
          action: "sign_in_failed",
          details: { provider: LOCAL_PROVIDER, reason: error.code },
        });
      }
      throw error;
    });
    return c.json(await afterPassword(c, user));
  });

  const TicketSchema = z.string().min(1).max(1000);
  const CodeSchema = z.string().min(1).max(100);

  routes.post("/two-factor/verify", async (c) => {
    requireLocalSignIn();
    const body = await readBody(c, z.object({ ticket: TicketSchema, code: CodeSchema }));
    const user = await resolveTwoFactorTicket(pool, body.ticket, masterKey);
    const twoFactor = await verifySecondFactor(pool, user, body.code, masterKey).catch(
      async (error: unknown) => {
        if (error instanceof AuthError && error.code === "invalid_code") {
          await auditRequest(services, c, pool, {
            actor: { type: "unknown", id: null, name: user.email },
            action: "sign_in_failed",
            details: { provider: LOCAL_PROVIDER, reason: error.code },
          });
        }
        throw error;
      },
    );
    await startSession(c, user, LOCAL_PROVIDER, { twoFactor });
    return c.json({ user: await describeUser(user) });
  });

  routes.post("/two-factor/setup", async (c) => {
    requireLocalSignIn();
    const body = await readBody(
      c,
      z.union([
        z.object({ ticket: TicketSchema }),
        z.object({ currentPassword: z.string().max(1000) }),
      ]),
    );
    const user =
      "ticket" in body
        ? await resolveTwoFactorTicket(pool, body.ticket, masterKey)
        : await requireOwnPassword(requireUser(c).userId, body.currentPassword);
    return c.json(await beginTwoFactorSetup(pool, user, masterKey), 200, {
      "Cache-Control": "no-store",
    });
  });

  routes.post("/two-factor/enable", async (c) => {
    requireLocalSignIn();
    const { ticket, code } = await readBody(
      c,
      z.object({ ticket: TicketSchema.optional(), code: CodeSchema }),
    );
    const principal = ticket === undefined ? requireUser(c) : null;
    const { user, recoveryCodes } = await withTransaction(pool, async (tx) => {
      const found = principal
        ? await findUserById(tx, principal.userId)
        : await resolveTwoFactorTicket(tx, ticket!, masterKey);
      if (!found) throw new ApiError(401, "unauthenticated", "Sign in or send an API key");
      const codes = await enableTwoFactor(tx, found, code, masterKey);
      // Whoever knew the password alone is out.
      await revokeUserSessions(tx, found.id, principal?.sessionId);
      await auditRequest(services, c, tx, { actor: asActor(found), action: "two_factor_enabled" });
      return { user: (await findUserById(tx, found.id))!, recoveryCodes: codes };
    });
    if (!principal) await startSession(c, user, LOCAL_PROVIDER, { twoFactor: "app" });
    return c.json({ user: await describeUser(user), recoveryCodes }, 200, {
      "Cache-Control": "no-store",
    });
  });

  routes.post("/two-factor/disable", async (c) => {
    requireLocalSignIn();
    const { currentPassword } = await readBody(
      c,
      z.object({ currentPassword: z.string().max(1000) }),
    );
    const user = await requireOwnPassword(requireUser(c).userId, currentPassword);
    if ((await getInstanceSettings(pool)).requireTwoFactor) {
      throw new AuthError(
        "two_factor_required",
        "Two-factor authentication is required on this instance",
      );
    }
    await removeTwoFactor(pool, user.id);
    await auditRequest(services, c, pool, { action: "two_factor_disabled" });
    return c.body(null, 204);
  });

  routes.post("/two-factor/recovery-codes", async (c) => {
    requireLocalSignIn();
    const { currentPassword } = await readBody(
      c,
      z.object({ currentPassword: z.string().max(1000) }),
    );
    const user = await requireOwnPassword(requireUser(c).userId, currentPassword);
    const recoveryCodes = await renewRecoveryCodes(pool, user);
    await auditRequest(services, c, pool, { action: "recovery_codes_renewed" });
    return c.json({ recoveryCodes }, 200, { "Cache-Control": "no-store" });
  });

  routes.post("/sign-out", async (c) => {
    const principal = c.get("principal");
    let redirectUrl: string | null = null;
    if (principal?.type === "user") {
      const res = await pool.query<UserSessionRow>("SELECT * FROM user_sessions WHERE id = $1", [
        principal.sessionId,
      ]);
      await revokeSession(pool, principal.sessionId);
      if (res.rows[0]) redirectUrl = await providerSignOutUrl(res.rows[0]);
    }
    clearSessionCookie(c);
    return c.json({ redirectUrl });
  });

  routes.get("/session", async (c) => {
    const principal = requireUser(c);
    const user = await findUserById(pool, principal.userId);
    if (!user) {
      throw new ApiError(401, "unauthenticated", "Sign in or send an API key");
    }
    return c.json({ user: await describeUser(user) });
  });

  routes.post("/password", async (c) => {
    requireLocalSignIn();
    const principal = requireUser(c);
    const body = await readBody(
      c,
      z.object({ currentPassword: z.string().max(1000), newPassword: z.string().max(1000) }),
    );
    const user = await requireOwnPassword(principal.userId, body.currentPassword);
    await setUserPassword(pool, user.id, body.newPassword, principal.sessionId);
    await auditRequest(services, c, pool, { action: "password_changed" });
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
    const user = await withTransaction(pool, async (tx) => {
      const added = await acceptInvitation(tx, body);
      await auditRequest(services, c, tx, {
        actor: asActor(added),
        action: "user_added",
        target: { id: added.id, name: added.email },
        details: { role: added.role },
      });
      return added;
    });
    return c.json(await afterPassword(c, user), 201);
  });

  /** Runs after the answer, so neither its text nor its timing tells whether an account exists. */
  const mailResetLink = async (c: Context<ApiHonoEnv>, email: string): Promise<void> => {
    try {
      const link = await withTransaction(pool, async (tx) => {
        const created = await createEmailedResetLink(tx, email);
        if (created) {
          await auditRequest(services, c, tx, {
            actor: { type: "unknown", id: null, name: "Unknown" },
            action: "password_link_created",
            target: { id: created.user.id, name: created.user.email },
          });
        }
        return created;
      });
      if (!link) return;
      const url = buildLinkUrl(env.PUBLIC_DASHBOARD_URL, "password_reset", link.token);
      await mailer!.send({
        to: link.user.email,
        subject: "Choose a new password for open-vod",
        text: [
          `Someone, probably you, asked for a new password for ${link.user.email}.`,
          `Open this link to choose one. It works once, within 30 minutes:\n\n${url}`,
          "If it was not you, ignore this mail. Your password stays as it is.",
        ].join("\n\n"),
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "password_reset_mail_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  routes.post("/forgot-password", async (c) => {
    requireLocalSignIn();
    if (!mailer) {
      throw new ApiError(409, "mail_not_configured", "This instance cannot send mail. Ask an owner");
    }
    const { email } = await readBody(c, z.object({ email: z.string().trim().min(1).max(320) }));
    const ip = clientIp(c, trustedProxies);
    const allowed =
      (ip === null || (await reserveAttempt(pool, `reset-ip:${ip}`, RESET_MAIL_IP_THROTTLE))) &&
      (await reserveAttempt(
        pool,
        `reset:${hashToken(normalizeEmail(email))}`,
        RESET_MAIL_THROTTLE,
      ));
    if (!allowed) {
      throw new AuthError("too_many_attempts", "Too many requests. Wait 15 minutes and try again");
    }
    void mailResetLink(c, email);
    return c.json({}, 202);
  });

  routes.post("/reset-password", async (c) => {
    requireLocalSignIn();
    const body = await readBody(
      c,
      z.object({ token: z.string().min(1).max(200), password: z.string().max(1000) }),
    );
    const user = await withTransaction(pool, async (tx) => {
      const changed = await resetPassword(tx, body);
      await auditRequest(services, c, tx, {
        actor: asActor(changed),
        action: "password_changed",
      });
      return changed;
    });
    return c.json(await afterPassword(c, user));
  });

  // Works even with local sign-in turned off: it is the way in when the provider is down.
  routes.post("/one-time-sign-in", async (c) => {
    const { token } = await readBody(c, z.object({ token: z.string().min(1).max(200) }));
    const user = await withTransaction(pool, (tx) => useOneTimeSignInLink(tx, token));
    await startSession(c, user, "one_time_link");
    return c.json({ user: await describeUser(user) });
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
      }),
    );
  };

  /** Finds or creates the account of someone a provider vouches for, and signs them in. */
  const admit = async (
    c: Context<ApiHonoEnv>,
    settings: ExternalProviderSettings,
    identity: ExternalIdentity,
  ): Promise<void> => {
    const { user, identityId } = await withTransaction(pool, async (tx) => {
      const resolved = await resolveExternalUser(tx, settings, identity);
      const { user: found, isNew } = resolved;
      const from = describeAccess(
        resolved.previousRole,
        libraryRolesResource(resolved.previousLibraryRoles),
      );
      const to = describeAccess(
        found.role,
        libraryRolesResource(await listLibraryRoles(tx, found.id)),
      );
      if (isNew || from !== to) {
        await auditRequest(services, c, tx, {
          actor: asActor(found),
          action: isNew ? "user_added" : "user_role_changed",
          target: { id: found.id, name: found.email },
          details: { role: isNew ? to : { from, to }, provider: settings.name },
        });
      }
      return resolved;
    });
    const { idToken, refreshToken } = identity;
    await startSession(c, user, settings.name, { identityId, tokens: { idToken, refreshToken } });
  };

  /** Records a refused person and sends the browser back with the reason. */
  const refuseSignIn = async (
    c: Context<ApiHonoEnv>,
    name: string,
    identity: ExternalIdentity | null,
    error: unknown,
  ): Promise<Response> => {
    logSignInFailure(name, error);
    const code = error instanceof AuthError ? error.code : "sign_in_failed";
    // Without an identity the provider vouched for nobody, and anyone can open this address.
    if (identity) {
      await auditRequest(services, c, pool, {
        actor: { type: "unknown", id: null, name: identity.email ?? identity.subject },
        action: "sign_in_failed",
        details: { provider: name, reason: code },
      });
    }
    return c.redirect(signInPageUrl(name, code));
  };

  routes.get("/providers/:name/login", async (c) => {
    const name = c.req.param("name");
    const proxy = headerProviders.get(name);
    if (proxy) {
      const identity = readHeaderIdentity(c, proxy, trustedProxies);
      try {
        await admit(c, proxy.settings, identity);
      } catch (error) {
        return refuseSignIn(c, name, identity, error);
      }
      return c.redirect(
        `${env.PUBLIC_DASHBOARD_URL}${safeReturnPath(c.req.query("returnTo"))}`,
      );
    }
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
    let identity: ExternalIdentity | null = null;
    try {
      const saved = readSignInState(c, name);
      identity = await driver.completeSignIn({
        currentUrl: new URL(c.req.url),
        callbackUrl: callbackUrl(name),
        state: saved.state,
      });
      await admit(c, driver.settings, identity);
      return c.redirect(`${env.PUBLIC_DASHBOARD_URL}${saved.returnTo}`);
    } catch (error) {
      return refuseSignIn(c, name, identity, error);
    }
  });

  return routes;
}
