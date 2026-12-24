import { z } from "zod";
import { isValidHttpUrl } from "../cdn.js";
import { isLoopbackHost } from "../net.js";
import { type AuthProviderDriver, type LibraryRole, LibraryRoleSchema } from "../schemas.js";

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
  defaultRole: LibraryRole;
  /** Group name to what it grants. Null means roles are managed in the dashboard. */
  roleMapping: RoleMapping | null;
  groupClaimName: string;
  identifierKey: string;
  /** Copy the name and email from the provider at every sign-in. */
  syncUserInfo: boolean;
}

export interface OpenIdProviderSettings extends ExternalProviderSettings {
  driver: "openid";
  issuerUrl: string;
  clientId: string;
  clientSecret: string | null;
  scope: string;
}

export interface AuthSettings {
  localEnabled: boolean;
  external: OpenIdProviderSettings[];
}

/** What a provider told us about the person who just signed in there. */
export interface ExternalIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  groups: string[];
  profile: Record<string, unknown>;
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
  beginSignIn(params: { callbackUrl: string }): Promise<SignInRedirect>;
  completeSignIn(params: {
    /** The full URL the provider sent the browser back to. */
    currentUrl: URL;
    callbackUrl: string;
    state: Record<string, string>;
  }): Promise<ExternalIdentity>;
}

function readBoolean(name: string, raw: string | undefined, fallback: boolean): boolean {
  const value = raw?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be "true" or "false"`);
}

function readRole(name: string, raw: string | undefined, fallback: LibraryRole): LibraryRole {
  const value = raw?.trim();
  if (!value) return fallback;
  const parsed = LibraryRoleSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`${name} must be a role name: ${LibraryRoleSchema.options.join(" or ")}`);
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

function readIssuerUrl(name: string, raw: string | undefined, isProduction: boolean): string {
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

  const external = [...new Set(names)].map((name): OpenIdProviderSettings => {
    if (!PROVIDER_NAME_RE.test(name)) {
      throw new Error(
        `AUTH_PROVIDERS: "${name}" must start with a letter and use only letters, digits and underscores`,
      );
    }
    const prefix = `AUTH_${name.toUpperCase()}_`;
    const read = (key: string): string | undefined => source[`${prefix}${key}`];

    const driver = read("DRIVER")?.trim();
    if (driver !== "openid") {
      throw new Error(`${prefix}DRIVER must be "openid"${driver ? `, got "${driver}"` : ""}`);
    }
    const clientId = read("CLIENT_ID")?.trim();
    if (!clientId) {
      throw new Error(`${prefix}CLIENT_ID is required`);
    }

    return {
      name,
      driver,
      label: read("LABEL")?.trim() || `Sign in with ${name}`,
      icon: read("ICON")?.trim() || null,
      issuerUrl: readIssuerUrl(`${prefix}ISSUER_URL`, read("ISSUER_URL"), isProduction),
      clientId,
      clientSecret: read("CLIENT_SECRET")?.trim() || null,
      scope: read("SCOPE")?.trim() || "openid profile email",
      identifierKey: read("IDENTIFIER_KEY")?.trim() || "sub",
      allowPublicRegistration: readBoolean(
        `${prefix}ALLOW_PUBLIC_REGISTRATION`,
        read("ALLOW_PUBLIC_REGISTRATION"),
        false,
      ),
      requireVerifiedEmail: readBoolean(
        `${prefix}REQUIRE_VERIFIED_EMAIL`,
        read("REQUIRE_VERIFIED_EMAIL"),
        false,
      ),
      defaultRole: readRole(`${prefix}DEFAULT_ROLE`, read("DEFAULT_ROLE"), "editor"),
      roleMapping: readRoleMapping(`${prefix}ROLE_MAPPING`, read("ROLE_MAPPING")),
      groupClaimName: read("GROUP_CLAIM_NAME")?.trim() || "groups",
      syncUserInfo: readBoolean(`${prefix}SYNC_USER_INFO`, read("SYNC_USER_INFO"), false),
    };
  });

  if (!localEnabled && external.length === 0) {
    throw new Error("AUTH_DISABLE_DEFAULT is true but AUTH_PROVIDERS lists no other provider");
  }
  return { localEnabled, external };
}
