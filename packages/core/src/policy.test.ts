import { describe, expect, it } from "vitest";
import { can, type PolicyAction, type PolicyResource, type Principal } from "./policy.js";

const user = (role: "owner" | "editor"): Principal => ({
  type: "user",
  userId: "u",
  email: "u@example.com",
  role,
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
const content: PolicyResource[] = ["video", "upload", "collection", "playback_session"];
const ownerOnly: PolicyResource[] = ["embed_secret", "api_key", "user", "audit_log", "instance"];

describe("can", () => {
  it("lets owners do everything", () => {
    for (const resource of [...content, ...ownerOnly, "library"] as PolicyResource[]) {
      for (const action of actions) expect(can(user("owner"), action, resource)).toBe(true);
    }
  });

  it("limits editors and full API keys to content", () => {
    for (const principal of [user("editor"), key("full")]) {
      for (const action of actions) {
        for (const resource of content) expect(can(principal, action, resource)).toBe(true);
        for (const resource of ownerOnly) expect(can(principal, action, resource)).toBe(false);
      }
      for (const action of actions) {
        expect(can(principal, action, "library")).toBe(action === "read");
      }
    }
  });

  it("limits playback keys to creating playback sessions", () => {
    for (const resource of [...content, ...ownerOnly, "library"] as PolicyResource[]) {
      for (const action of actions) {
        expect(can(key("playback"), action, resource)).toBe(
          resource === "playback_session" && action === "create",
        );
      }
    }
  });
});
