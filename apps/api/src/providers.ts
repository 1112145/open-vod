import type { BlockList } from "node:net";
import {
  type AuthDriver,
  type AuthSettings,
  AuthError,
  type ExternalIdentity,
  type HeaderProviderSettings,
  OAuth2Driver,
  OpenIdDriver,
} from "@open-vod/core";
import type { Context } from "hono";
import { forwardingPeer, parseTrustedProxies } from "./client-ip.js";

export interface HeaderProvider {
  settings: HeaderProviderSettings;
  proxies: BlockList;
}

export interface Providers {
  /** Providers that a browser is sent to. */
  authDrivers: ReadonlyMap<string, AuthDriver>;
  /** Reverse proxies that name the person in a header. */
  headerProviders: ReadonlyMap<string, HeaderProvider>;
}

export function createProviders(auth: AuthSettings, trustedProxies: string): Providers {
  const authDrivers = new Map<string, AuthDriver>();
  const headerProviders = new Map<string, HeaderProvider>();
  for (const settings of auth.external) {
    if (settings.driver === "openid") authDrivers.set(settings.name, new OpenIdDriver(settings));
    else if (settings.driver === "oauth2") authDrivers.set(settings.name, new OAuth2Driver(settings));
    else {
      const variable = `AUTH_${settings.name.toUpperCase()}_TRUSTED_PROXIES`;
      // Anyone in a trusted network could sign in as anyone, so guessing it is not good enough.
      if (trustedProxies.split(",").some((entry) => entry.trim() === "private")) {
        throw new Error(
          `TRUSTED_PROXIES must list exact addresses instead of "private" when a provider uses the driver "header"`,
        );
      }
      headerProviders.set(settings.name, {
        settings,
        proxies: parseTrustedProxies(settings.trustedProxies, variable),
      });
    }
  }
  return { authDrivers, headerProviders };
}

/** Reads who the reverse proxy says is there, if it really was that proxy. */
export function readHeaderIdentity(
  c: Context,
  { settings, proxies }: HeaderProvider,
  trustedProxies: BlockList,
): ExternalIdentity {
  const read = (name: string): string | null => c.req.header(name)?.trim() || null;
  const subject = read(settings.identifierKey);
  if (!subject || !forwardingPeer(c, proxies, trustedProxies)) {
    throw new AuthError(
      "sign_in_failed",
      "Your request did not come through the proxy that signs people in",
    );
  }
  const email = read(settings.emailKey);
  const name = read(settings.nameHeader);
  const groups = (read(settings.groupClaimName) ?? "")
    .split(/[,|]/)
    .map((group) => group.trim())
    .filter(Boolean);
  return {
    // Written differently, an address is still the same person.
    subject: settings.identifierKey === settings.emailKey ? subject.toLowerCase() : subject,
    email,
    emailVerified: settings.trustEmail,
    name,
    groups,
    profile: { email, name, groups },
  };
}
