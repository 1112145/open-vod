import { describe, expect, it } from "vitest";
import type { LibraryRoles } from "./library-roles.js";
import {
  canInInstance,
  canInLibrary,
  type LibraryResource,
  type PolicyAction,
  type Principal,
} from "./policy.js";
import type { Role } from "./schemas.js";

const user = (role: Role, libraryRoles: LibraryRoles = {}): Principal => ({
  type: "user",
  userId: "u",
  email: "u@example.com",
  role,
  libraryRoles,
  sessionId: "s",
});
const key = (scope: "full" | "playback"): Principal => ({
  type: "api_key",
  name: "LMS",
  apiKeyId: "k",
  libraryId: "l",
  scope,
});

const actions: PolicyAction[] = ["read", "create", "update", "delete"];
const content: LibraryResource[] = ["video", "upload", "collection", "playback_session"];
const ownerOnly: LibraryResource[] = ["embed_secret", "webhook", "api_key"];
const all: LibraryResource[] = [...content, ...ownerOnly, "library"];

const expectEverything = (principal: Principal, allowed: boolean, library = "l"): void => {
  for (const resource of all) {
    for (const action of actions) {
      expect(canInLibrary(principal, action, resource, library)).toBe(allowed);
    }
  }
};

describe("canInLibrary", () => {
  it("lets owners do everything, in every library or in their own", () => {
    expectEverything(user("owner"), true);
    expectEverything(user("editor", { l: "owner" }), true);
    expectEverything(user("member", { l: "owner" }), true);
  });

  it("limits editors and full API keys to content", () => {
    for (const principal of [user("editor"), user("member", { l: "editor" }), key("full")]) {
      for (const action of actions) {
        for (const resource of content) {
          expect(canInLibrary(principal, action, resource, "l")).toBe(true);
        }
        for (const resource of ownerOnly) {
          expect(canInLibrary(principal, action, resource, "l")).toBe(false);
        }
        expect(canInLibrary(principal, action, "library", "l")).toBe(action === "read");
      }
    }
  });

  it("gives members and API keys nothing in other libraries", () => {
    expectEverything(user("member", { l: "owner" }), false, "other");
    expectEverything(user("member"), false);
    expectEverything(key("full"), false, "other");
  });

  it("limits playback keys to creating playback sessions", () => {
    for (const resource of all) {
      for (const action of actions) {
        expect(canInLibrary(key("playback"), action, resource, "l")).toBe(
          resource === "playback_session" && action === "create",
        );
      }
    }
  });
});

describe("canInInstance", () => {
  it("is only for owners of the instance", () => {
    expect(canInInstance(user("owner"))).toBe(true);
    for (const principal of [user("editor", { l: "owner" }), user("member", { l: "owner" }), key("full")]) {
      expect(canInInstance(principal)).toBe(false);
    }
  });
});
