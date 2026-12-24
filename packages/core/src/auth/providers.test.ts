import { describe, expect, it } from "vitest";
import { resolveMappedRoles } from "./external.js";
import { buildLinkUrl } from "./invitations.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { parseAuthSettings } from "./providers.js";

const company = {
  AUTH_PROVIDERS: "local, company",
  AUTH_COMPANY_DRIVER: "openid",
  AUTH_COMPANY_ISSUER_URL: "https://id.example.com",
  AUTH_COMPANY_CLIENT_ID: "open-vod",
};

describe("parseAuthSettings", () => {
  it("only enables local sign-in by default", () => {
    expect(parseAuthSettings({})).toEqual({ localEnabled: true, external: [] });
    expect(parseAuthSettings({ AUTH_PROVIDERS: "local" }).external).toEqual([]);
  });

  it("reads a provider with Directus-style variables and defaults", () => {
    const settings = parseAuthSettings({
      ...company,
      AUTH_COMPANY_ROLE_MAPPING: '{"vod-admins":"owner"}',
    });
    expect(settings.localEnabled).toBe(true);
    expect(settings.external).toEqual([
      expect.objectContaining({
        name: "company",
        label: "Sign in with company",
        scope: "openid profile email",
        identifierKey: "sub",
        groupClaimName: "groups",
        defaultRole: "editor",
        allowPublicRegistration: false,
        roleMapping: { "vod-admins": "owner" },
      }),
    ]);
  });

  it.each([
    [{ AUTH_COMPANY_DRIVER: "ldap" }, /AUTH_COMPANY_DRIVER/],
    [{ AUTH_COMPANY_CLIENT_ID: "" }, /AUTH_COMPANY_CLIENT_ID/],
    [{ AUTH_COMPANY_ISSUER_URL: "" }, /AUTH_COMPANY_ISSUER_URL/],
    [{ AUTH_COMPANY_ROLE_MAPPING: "{oops" }, /AUTH_COMPANY_ROLE_MAPPING/],
    [{ AUTH_COMPANY_ROLE_MAPPING: '{"a":"admin"}' }, /AUTH_COMPANY_ROLE_MAPPING/],
    [{ AUTH_COMPANY_ROLE_MAPPING: '{"a":{"library":"x"}}' }, /AUTH_COMPANY_ROLE_MAPPING/],
    [{ AUTH_COMPANY_DEFAULT_ROLE: "admin" }, /AUTH_COMPANY_DEFAULT_ROLE/],
    [{ AUTH_COMPANY_ALLOW_PUBLIC_REGISTRATION: "yes" }, /ALLOW_PUBLIC_REGISTRATION/],
    [
      { NODE_ENV: "production", AUTH_COMPANY_ISSUER_URL: "http://id.example.com" },
      /AUTH_COMPANY_ISSUER_URL must use https/,
    ],
  ])("names the variable that is wrong: %o", (override, message) => {
    expect(() => parseAuthSettings({ ...company, ...override })).toThrow(message);
  });

  it("refuses to start without any way to sign in", () => {
    expect(() =>
      parseAuthSettings({ AUTH_PROVIDERS: "local", AUTH_DISABLE_DEFAULT: "true" }),
    ).toThrow(/AUTH_DISABLE_DEFAULT/);
  });
});

describe("resolveMappedRoles", () => {
  const mapping = { "vod-admins": "owner", "vod-editors": "editor" } as const;

  it("picks the strongest role and ignores other groups", () => {
    expect(resolveMappedRoles(mapping, ["vod-editors", "vod-admins"])?.role).toBe("owner");
    expect(resolveMappedRoles(mapping, ["marketing", "vod-editors"])?.role).toBe("editor");
    expect(resolveMappedRoles(mapping, ["marketing"])).toBeNull();
    expect(resolveMappedRoles(mapping, ["constructor", "__proto__"])).toBeNull();
  });

  it("adds up roles in single libraries", () => {
    const perLibrary = {
      ...mapping,
      training: { library: "training", role: "editor" },
      "training-leads": { library: "training", role: "owner" },
      sales: { library: "sales", role: "editor" },
    } as const;
    expect(resolveMappedRoles(perLibrary, ["training-leads", "training", "sales"])).toEqual({
      role: "member",
      libraryRoles: { training: "owner", sales: "editor" },
    });
    expect(resolveMappedRoles(perLibrary, ["vod-editors", "training-leads"])).toEqual({
      role: "editor",
      libraryRoles: { training: "owner" },
    });
    expect(resolveMappedRoles(perLibrary, ["vod-admins", "training"])).toEqual({
      role: "owner",
      libraryRoles: {},
    });
  });
});

describe("passwords and links", () => {
  it("hashes with Argon2id and OWASP parameters", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, "correct horse battery")).toBe(true);
    expect(await verifyPassword(stored, "wrong horse battery")).toBe(false);
    expect(await verifyPassword(null, "correct horse battery")).toBe(false);
  });

  it("refuses passwords under 12 characters", async () => {
    await expect(hashPassword("short pass1")).rejects.toMatchObject({ code: "password_too_short" });
  });

  it("keeps link tokens out of anything a server sees", () => {
    const url = new URL(buildLinkUrl("https://vod.example.com", "invite", "secret-token"));
    expect(url.pathname + url.search).toBe("/accept-invitation");
    expect(url.hash).toBe("#secret-token");
  });
});
