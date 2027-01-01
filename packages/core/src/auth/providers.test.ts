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

  it("takes every role as the default one", () => {
    for (const role of ["owner", "editor", "member"]) {
      const settings = parseAuthSettings({ ...company, AUTH_COMPANY_DEFAULT_ROLE: role });
      expect(settings.external[0]!.defaultRole).toBe(role);
    }
  });

  it("reads OAuth 2.0 and header providers", () => {
    const { external } = parseAuthSettings({
      AUTH_PROVIDERS: "github,proxy",
      AUTH_GITHUB_DRIVER: "oauth2",
      AUTH_GITHUB_AUTHORIZE_URL: "https://github.com/login/oauth/authorize",
      AUTH_GITHUB_ACCESS_URL: "https://github.com/login/oauth/access_token",
      AUTH_GITHUB_PROFILE_URL: "https://api.github.com/user",
      AUTH_GITHUB_CLIENT_ID: "abc",
      AUTH_GITHUB_IDENTIFIER_KEY: "id",
      AUTH_PROXY_DRIVER: "header",
      AUTH_PROXY_TRUSTED_PROXIES: "10.0.0.5",
    });
    expect(external[0]).toMatchObject({ driver: "oauth2", identifierKey: "id", trustEmail: false });
    expect(external[1]).toMatchObject({
      driver: "header",
      identifierKey: "remote-email",
      groupClaimName: "remote-groups",
      trustEmail: true,
    });
  });

  it("does not take ID tokens for access tokens", () => {
    const api = {
      AUTH_COMPANY_API_SCOPE_MAPPING: '{"playback":"playback"}',
      AUTH_COMPANY_API_AUDIENCE: "open-vod-api",
    };
    expect(parseAuthSettings({ ...company, ...api }).external[0]).toMatchObject({
      api: { audience: "open-vod-api", scopeClaim: "scope", library: null },
    });
    const same = { ...api, AUTH_COMPANY_API_AUDIENCE: company.AUTH_COMPANY_CLIENT_ID };
    expect(() => parseAuthSettings({ ...company, ...same })).toThrow(/must differ/);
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
