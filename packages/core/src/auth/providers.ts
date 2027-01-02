import { z } from "zod";
import { isValidHttpUrl } from "../cdn.js";
import { isLoopbackHost } from "../net.js";
import {
  type ApiKeyScope,
  ApiKeyScopeSchema,
  type AuthProviderDriver,
  LibraryRoleSchema,
  type Role,
  RoleSchema,
} from "../schemas.js";

export const LOCAL_PROVIDER = "local";

const PROVIDER_NAME_RE = /^[a-z][a-z0-9_]*$/;

/** A role in every library, or in the one with this short name. */
const RoleGrantSchema = z.union([
  LibraryRoleSchema,
  z.strictObject({ library: z.string().min(1), role: LibraryRoleSchema }),
]);
export type RoleMapping = Record<string, z.infer<typeof RoleGrantSchema>>;

/** Settings that every external provider shares, whatever protocol it speaks. */
export interface ExternalProviderSettings {
  name: string;
  driver: Exclude<AuthProviderDriver, "local">;
  label: string;
  icon: string | null;
  /** Let anyone the provider knows get an account with `defaultRole`. */
  allowPublicRegistration: boolean;
  requireVerifiedEmail: boolean;
  /** As a "member" they see nothing until an owner gives them a role in a library. */
  defaultRole: Role;
  /** Group name to what it grants. Null means roles are managed in the dashboard. */
  roleMapping: RoleMapping | null;
  groupClaimName: string;
  /** Name of the claim, profile field or header that identifies a person. */
  identifierKey: string;
  emailKey: string;
  /** The provider only hands out addresses that belong to the person. */
  trustEmail: boolean;
  /** Copy the name and email from the provider at every sign-in. */
  syncUserInfo: boolean;
}

export interface OpenIdProviderSettings extends ExternalProviderSettings {
  driver: "openid";
  issuerUrl: string;
  clientId: string;
  clientSecret: string | null;
  scope: string;
  /** Lets programs call the API with access tokens of this provider. */
  api: ProviderApiSettings | null;
}

export interface ProviderApiSettings {
  audience: string;
  scopeClaim: string;
  /** Claim value to scope. */
  scopeMapping: Record<string, ApiKeyScope>;
  /** Short name of the library these programs work in, or null for the oldest. */
  library: string | null;
}

export interface OAuth2ProviderSettings extends ExternalProviderSettings {
  driver: "oauth2";
  authorizeUrl: string;
  accessUrl: string;
  profileUrl: string;
  clientId: string;
  clientSecret: string | null;
  scope: string;
}

/** A reverse proxy that signs people in and names them in a header. */
export interface HeaderProviderSettings extends ExternalProviderSettings {
  driver: "header";
  /** Addresses that may send the headers, written like TRUSTED_PROXIES. */
  trustedProxies: string;
  nameHeader: string;
}

export type ProviderSettings =
  | OpenIdProviderSettings
  | OAuth2ProviderSettings
  | HeaderProviderSettings;

export interface AuthSettings {
  localEnabled: boolean;
  external: ProviderSettings[];
}

/** What a provider told us about the person who just signed in there. */
export interface ExternalIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  groups: string[];
  profile: Record<string, unknown>;
  /** Proves to the provider who signs out there. */
  idToken?: string | undefined;
  /** Tells later whether the person may still sign in. */
  refreshToken?: string | undefined;
}

export interface SignInRedirect {
  url: string;
  /** Kept by the browser in an encrypted cookie and handed back to `completeSignIn`. */
  state: Record<string, string>;
}

/**
 * One external way to sign in. Drivers only prove who someone is; accounts, roles and sessions
 * are handled the same way for all of them, so a new driver touches no endpoint.
 */
export interface AuthDriver {
  readonly settings: ExternalProviderSettings;
  beginSignIn(params: {
    callbackUrl: string;
    /** Have the provider ask who it is, even if it still knows the browser. */
    askAgain?: boolean;
  }): Promise<SignInRedirect>;
  completeSignIn(params: {
    /** The full URL the provider sent the browser back to. */
    currentUrl: URL;
    callbackUrl: string;
    state: Record<string, string>;
  }): Promise<ExternalIdentity>;
  /** Where the browser goes to sign out at the provider too, or null when it has no such page. */
  endSessionUrl?(params: { idToken: string; returnUrl: string }): Promise<string | null>;
  /** Returns the refresh token to use next time, or null when the provider ended the access. */
  refresh?(refreshToken: string): Promise<string | null>;
  /** Checks an access token for the API. Returns null when it is from another provider. */
  verifyApiToken?(token: string): Promise<ApiTokenClaims | null>;
}

export interface ApiTokenClaims {
  subject: string;
  scope: ApiKeyScope | null;
}

function readBoolean(name: string, raw: string | undefined, fallback: boolean): boolean {
  const value = raw?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be "true" or "false"`);
}

function readRole(name: string, raw: string | undefined, fallback: Role): Role {
  const value = raw?.trim();
  if (!value) return fallback;
  const parsed = RoleSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`${name} must be a role name: ${RoleSchema.options.join(", ")}`);
  }
  return parsed.data;
}

function readRoleMapping(name: string, raw: string | undefined): RoleMapping | null {
  const value = raw?.trim();
  if (!value) return null;
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    throw new Error(`${name} must be JSON, for example {"vod-admins":"owner"}`);
  }
  const parsed = z.record(z.string(), RoleGrantSchema).safeParse(json);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    throw new Error(
      `${name} must map group names to roles (${LibraryRoleSchema.options.join(" or ")}), for example {"vod-admins":"owner"} or {"training-editors":{"library":"training","role":"editor"}}`,
    );
  }
  return parsed.data;
}

function readProviderUrl(name: string, raw: string | undefined, isProduction: boolean): string {
  const value = raw?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  if (!isValidHttpUrl(value)) {
    throw new Error(`${name} must be a valid URL`);
  }
  const url = new URL(value);
  if (url.protocol === "http:" && isProduction && !isLoopbackHost(url.hostname)) {
    throw new Error(`${name} must use https`);
  }
  return value;
}

/** Reads the variables that let programs call the API with access tokens of a provider. */
function readApiSettings(
  prefix: string,
  read: (key: string) => string | undefined,
  clientId: string,
): ProviderApiSettings | null {
  const audience = read("API_AUDIENCE")?.trim();
  if (!audience) return null;
  // Otherwise the ID token of anyone who signs in would pass as an access token.
  if (audience === clientId) {
    throw new Error(`${prefix}API_AUDIENCE must differ from ${prefix}CLIENT_ID`);
  }
  let mapping: unknown = null;
  try {
    mapping = JSON.parse(read("API_SCOPE_MAPPING") ?? "");
  } catch {
    // Reported below.
  }
  const parsed = z.record(z.string(), ApiKeyScopeSchema).safeParse(mapping);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    throw new Error(
      `${prefix}API_SCOPE_MAPPING must map claim values to scopes (${ApiKeyScopeSchema.options.join(" or ")}), for example {"vod:playback":"playback"}`,
    );
  }
  return {
    audience,
    scopeClaim: read("API_SCOPE_CLAIM")?.trim() || "scope",
    scopeMapping: parsed.data,
    library: read("API_LIBRARY")?.trim() || null,
  };
}

/**
 * Reads AUTH_PROVIDERS and the AUTH_<NAME>_* variables, named as in Directus. The built-in
 * "local" provider is on unless AUTH_DISABLE_DEFAULT is true, whether or not it is listed.
 */
export function parseAuthSettings(
  source: Record<string, string | undefined> = process.env,
): AuthSettings {
  const names = (source.AUTH_PROVIDERS ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0 && name !== LOCAL_PROVIDER);
  const localEnabled = !readBoolean(
    "AUTH_DISABLE_DEFAULT",
    source.AUTH_DISABLE_DEFAULT,
    false,
  );
  const isProduction = source.NODE_ENV === "production";

  const external = [...new Set(names)].map((name): ProviderSettings => {
    if (!PROVIDER_NAME_RE.test(name)) {
      throw new Error(
        `AUTH_PROVIDERS: "${name}" must start with a letter and use only letters, digits and underscores`,
      );
    }
    const prefix = `AUTH_${name.toUpperCase()}_`;
    const read = (key: string): string | undefined => source[`${prefix}${key}`];
    const readFlag = (key: string, fallback = false): boolean =>
      readBoolean(`${prefix}${key}`, read(key), fallback);
    const readRequired = (key: string): string => {
      const value = read(key)?.trim();
      if (!value) throw new Error(`${prefix}${key} is required`);
      return value;
    };
    const readUrl = (key: string): string =>
      readProviderUrl(`${prefix}${key}`, read(key), isProduction);

    const driver = read("DRIVER")?.trim();
    const shared = {
      name,
      label: read("LABEL")?.trim() || `Sign in with ${name}`,
      icon: read("ICON")?.trim() || null,
      emailKey: read("EMAIL_KEY")?.trim() || "email",
      trustEmail: readFlag("TRUST_EMAIL"),
      allowPublicRegistration: readFlag("ALLOW_PUBLIC_REGISTRATION"),
      requireVerifiedEmail: readFlag("REQUIRE_VERIFIED_EMAIL"),
      defaultRole: readRole(`${prefix}DEFAULT_ROLE`, read("DEFAULT_ROLE"), "editor"),
      roleMapping: readRoleMapping(`${prefix}ROLE_MAPPING`, read("ROLE_MAPPING")),
      groupClaimName: read("GROUP_CLAIM_NAME")?.trim() || "groups",
      syncUserInfo: readFlag("SYNC_USER_INFO"),
    };

    switch (driver) {
      case "openid": {
        const clientId = readRequired("CLIENT_ID");
        return {
          ...shared,
          driver,
          issuerUrl: readUrl("ISSUER_URL"),
          clientId,
          clientSecret: read("CLIENT_SECRET")?.trim() || null,
          scope: read("SCOPE")?.trim() || "openid profile email",
          identifierKey: read("IDENTIFIER_KEY")?.trim() || "sub",
          api: readApiSettings(prefix, read, clientId),
        };
      }
      case "oauth2":
        return {
          ...shared,
          driver,
          authorizeUrl: readUrl("AUTHORIZE_URL"),
          accessUrl: readUrl("ACCESS_URL"),
          profileUrl: readUrl("PROFILE_URL"),
          clientId: readRequired("CLIENT_ID"),
          clientSecret: read("CLIENT_SECRET")?.trim() || null,
          scope: read("SCOPE")?.trim() || "email",
          // Every provider names it differently, and a wrong guess could mix people up.
          identifierKey: readRequired("IDENTIFIER_KEY"),
        };
      case "header": {
        const emailKey = (read("EMAIL_HEADER")?.trim() || "Remote-Email").toLowerCase();
        return {
          ...shared,
          driver,
          trustedProxies: readRequired("TRUSTED_PROXIES"),
          emailKey,
          identifierKey: (read("IDENTIFIER_HEADER")?.trim() || emailKey).toLowerCase(),
          nameHeader: (read("NAME_HEADER")?.trim() || "Remote-Name").toLowerCase(),
          groupClaimName: (read("GROUPS_HEADER")?.trim() || "Remote-Groups").toLowerCase(),
          // The proxy decides who gets in, so its word counts unless the operator says otherwise.
          trustEmail: readFlag("TRUST_EMAIL", true),
        };
      }
      default:
        throw new Error(
          `${prefix}DRIVER must be "openid", "oauth2" or "header"${driver ? `, got "${driver}"` : ""}`,
        );
    }
  });

  if (!localEnabled && external.length === 0) {
    throw new Error("AUTH_DISABLE_DEFAULT is true but AUTH_PROVIDERS lists no other provider");
  }
  return { localEnabled, external };
}
