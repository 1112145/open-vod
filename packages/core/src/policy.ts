import type { LibraryRoles } from "./library-roles.js";
import type { ApiKeyScope, LibraryRole, Role } from "./schemas.js";

/** Who is making a request: a person with a dashboard session, or a machine with an API key. */
export type Principal =
  | {
      type: "user";
      userId: string;
      email: string;
      role: Role;
      libraryRoles: LibraryRoles;
      sessionId: string;
    }
  | {
      type: "api_key";
      /** Null for a program that uses an access token of an identity provider instead. */
      apiKeyId: string | null;
      name: string;
      libraryId: string;
      scope: ApiKeyScope;
    };

export type PolicyAction = "read" | "create" | "update" | "delete";

/** What belongs to one library. */
export type LibraryResource =
  | "video"
  | "upload"
  | "collection"
  | "playback_session"
  | "library"
  | "embed_secret"
  | "webhook"
  | "api_key";

/** What belongs to the whole instance. `libraries` is about adding and deleting them. */
export type InstanceResource = "libraries" | "user" | "audit_log" | "instance";

const CONTENT: ReadonlySet<LibraryResource> = new Set([
  "video",
  "upload",
  "collection",
  "playback_session",
]);

/** The role someone has in a library: the stronger of the instance's and the library's own. */
export function roleInLibrary(
  principal: Pick<Extract<Principal, { type: "user" }>, "role" | "libraryRoles">,
  libraryId: string,
): LibraryRole | null {
  const own = principal.libraryRoles[libraryId];
  if (principal.role === "owner" || own === "owner") return "owner";
  return principal.role === "editor" || own === "editor" ? "editor" : null;
}

/**
 * Together with `canInLibrary` the only place that decides what a principal may do. Endpoints ask
 * them, and never look at roles or scopes themselves, so custom roles can be added here later.
 */
export function canInInstance(principal: Principal): boolean {
  return principal.type === "user" && principal.role === "owner";
}

export function canInLibrary(
  principal: Principal,
  action: PolicyAction,
  resource: LibraryResource,
  libraryId: string,
): boolean {
  const mayWorkOnContent = CONTENT.has(resource) || (resource === "library" && action === "read");
  if (principal.type === "api_key") {
    if (principal.libraryId !== libraryId) return false;
    return principal.scope === "playback"
      ? resource === "playback_session" && action === "create"
      : mayWorkOnContent;
  }
  const role = roleInLibrary(principal, libraryId);
  return role === "owner" || (role === "editor" && mayWorkOnContent);
}
