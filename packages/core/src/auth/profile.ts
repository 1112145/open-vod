import { AuthError } from "./errors.js";
import type { ExternalIdentity, ExternalProviderSettings } from "./providers.js";

function readGroups(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string");
  return [];
}

function readString(value: unknown): string | null {
  // Some providers, such as GitHub, number their accounts.
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Reads who someone is from the claims or the profile that a provider sent. */
export function readIdentity(
  settings: ExternalProviderSettings,
  profile: Record<string, unknown>,
): ExternalIdentity {
  const subject = readString(profile[settings.identifierKey]);
  if (!subject) {
    throw new AuthError("sign_in_failed", `The provider sent no "${settings.identifierKey}" claim`);
  }
  return {
    subject,
    email: readString(profile[settings.emailKey]),
    emailVerified:
      settings.trustEmail || profile.email_verified === true || profile.email_verified === "true",
    name:
      readString(profile.name) ??
      readString(profile.preferred_username) ??
      readString(profile.login),
    groups: readGroups(profile[settings.groupClaimName]),
    profile,
  };
}

/**
 * Adds what an operator needs to find a wrong address or client secret. openid-client keeps the
 * provider's answer apart from its own message, and only the message is logged.
 */
export function explainProviderError(error: unknown): never {
  if (!(error instanceof Error)) throw error;
  const { error: code, error_description: text } = error as {
    error?: string;
    error_description?: string;
  };
  const cause = error.cause as Response | NodeJS.ErrnoException | undefined;
  let details: string | undefined;
  if (code) details = text ? `${code}: ${text}` : code;
  else if (cause instanceof Response) details = `status ${cause.status} from ${cause.url}`;
  // Several addresses that all refuse the connection leave no message, only a code.
  else if (cause instanceof Error) details = cause.message.trim() || cause.code;
  throw details ? new Error(`${error.message}: ${details.slice(0, 500)}`, { cause: error }) : error;
}
