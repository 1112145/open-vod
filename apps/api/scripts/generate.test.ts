import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { operations } from "../src/contract/operations.js";
import type { ApiServices } from "../src/services.js";
import { generatedFiles } from "./generated.js";

describe("the contract of the API", () => {
  it("describes every route, and nothing else", () => {
    // Building the routes only reads the settings.
    const env = {
      PUBLIC_API_URL: "http://localhost:3000",
      PUBLIC_DASHBOARD_URL: "http://localhost:5173",
      PUBLIC_PLAYER_URL: "http://localhost:5174",
    };
    const services = { env, auth: { external: [] }, authDrivers: new Map(), headerProviders: new Map() };
    const app = createApp({
      checkDb: async () => true,
      services: services as unknown as ApiServices,
    });
    const routes = app.routes
      .filter(({ method, path }) => method !== "ALL" && /^\/(v1|play|keys|logos)\b/.test(path))
      // The audit log refuses changes on purpose.
      .filter(({ method, path }) => method === "GET" || !path.startsWith("/v1/audit-log"))
      .map(({ method, path }) => `${method} ${path.replace(/:(\w+)(\{[^}]*\})?/g, "{$1}")}`);
    const described = Object.values(operations)
      .flatMap((group) => Object.values(group))
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect([...new Set(routes)].sort()).toEqual(described.sort());
  });

  it("has every error code in the API guide", async () => {
    const guide = await readFile(new URL("../../../docs/api.md", import.meta.url), "utf8");
    const documented = new Set(
      [...guide.matchAll(/^\| (\d{3}) \| (.*) \|$/gm)].flatMap(([, status, codes]) =>
        [...codes!.matchAll(/`(\w+)`/g)].map(([, code]) => `${status} ${code}`),
      ),
    );
    const thrown = new Set<string>();
    for (const file of globSync(`${import.meta.dirname}/../src/**/*.ts`)) {
      const source = await readFile(file, "utf8");
      for (const [, status, code] of source.matchAll(/new ApiError\(\s*(\d{3}),\s*"(\w+)"/g)) {
        // The guide describes these with one pattern.
        if (status !== "404") thrown.add(`${status} ${code}`);
      }
    }
    expect(thrown.size).toBeGreaterThan(30);
    expect([...thrown].filter((code) => !documented.has(code))).toEqual([]);
  });

  it("is what the documentation and the SDK were generated from", async () => {
    for (const { path, content } of generatedFiles()) {
      expect(await readFile(path, "utf8"), `${path}: run "pnpm generate"`).toBe(content);
    }
  });
});
