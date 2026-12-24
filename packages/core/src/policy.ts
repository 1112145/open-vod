import type { ApiKeyScope, Role } from "./schemas.js";

/** Who is making a request: a person with a dashboard session, or a machine with an API key. */
export type Principal =
  | { type: "user"; userId: string; email: string; role: Role; sessionId: string }
  | { type: "api_key"; apiKeyId: string; name: string; libraryId: string; scope: ApiKeyScope };

export type PolicyAction = "read" | "create" | "update" | "delete";

export type PolicyResource =
  | "video"
  | "upload"
  | "collection"
  | "playback_session"
  | "library"
  | "embed_secret"
  | "api_key"
  | "user"
  | "audit_log"
  | "instance";

const CONTENT: ReadonlySet<PolicyResource> = new Set([
  "video",
  "upload",
  "collection",
  "playback_session",
]);

/**
 * The only place that decides what a principal may do. Endpoints ask it, and never look at
 * roles or scopes themselves, so custom roles can be added here later.
 */
export function can(
  principal: Principal,
  action: PolicyAction,
  resource: PolicyResource,
): boolean {
  if (principal.type === "api_key") {
    if (principal.scope === "playback") {
      return resource === "playback_session" && action === "create";
    }
    return CONTENT.has(resource) || (resource === "library" && action === "read");
  }

  if (principal.role === "owner") {
    return true;
  }
  return CONTENT.has(resource) || (resource === "library" && action === "read");
}
