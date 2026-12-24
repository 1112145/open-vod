import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { OpenIdDriver } from "./openid.js";
import { parseAuthSettings } from "./providers.js";

const callbackUrl = "http://localhost:5173/v1/auth/providers/company/callback";
let server: Server | undefined;

/** A provider that knows the realm "team" and refuses every code. */
async function startProvider(): Promise<string> {
  const listening = createServer((req, res) => {
    const origin = `http://localhost:${(listening.address() as AddressInfo).port}`;
    const answer = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (req.url === "/team/.well-known/openid-configuration") {
      answer(200, {
        issuer: `${origin}/team`,
        authorization_endpoint: `${origin}/team/authorize`,
        token_endpoint: `${origin}/team/token`,
        jwks_uri: `${origin}/team/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    } else if (req.url === "/team/token") {
      answer(401, { error: "invalid_client", error_description: "Client authentication failed" });
    } else {
      answer(404, { error: "Realm does not exist" });
    }
  });
  server = listening;
  await new Promise<void>((done) => listening.listen(0, "localhost", done));
  return `http://localhost:${(listening.address() as AddressInfo).port}`;
}

function driverFor(issuerUrl: string): OpenIdDriver {
  const { external } = parseAuthSettings({
    AUTH_PROVIDERS: "company",
    AUTH_COMPANY_DRIVER: "openid",
    AUTH_COMPANY_ISSUER_URL: issuerUrl,
    AUTH_COMPANY_CLIENT_ID: "open-vod",
    AUTH_COMPANY_CLIENT_SECRET: "wrong",
  });
  const settings = external[0];
  if (settings?.driver !== "openid") throw new Error("Not an OpenID provider");
  return new OpenIdDriver(settings);
}

async function comeBackWith(driver: OpenIdDriver, answer: Record<string, string>) {
  const { state } = await driver.beginSignIn({ callbackUrl });
  const currentUrl = new URL(callbackUrl);
  currentUrl.search = new URLSearchParams({ ...answer, state: state.state! }).toString();
  return driver.completeSignIn({ currentUrl, callbackUrl, state });
}

afterEach(async () => {
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

describe("the reason of a failed sign-in, for the log", () => {
  it("names the address that a wrong issuer leads to", async () => {
    const origin = await startProvider();
    await expect(driverFor(`${origin}/temp`).beginSignIn({ callbackUrl })).rejects.toThrow(
      `status 404 from ${origin}/temp/.well-known/openid-configuration`,
    );
  });

  it("says that nothing answers", async () => {
    const origin = await startProvider();
    await new Promise((done) => server!.close(done));
    server = undefined;
    await expect(driverFor(`${origin}/team`).beginSignIn({ callbackUrl })).rejects.toThrow(
      "ECONNREFUSED",
    );
  });

  it("repeats why the provider refused the client", async () => {
    const driver = driverFor(`${await startProvider()}/team`);
    await expect(comeBackWith(driver, { code: "a-code" })).rejects.toThrow(
      "invalid_client: Client authentication failed",
    );
  });

  it("repeats why the provider refused the person", async () => {
    const driver = driverFor(`${await startProvider()}/team`);
    await expect(
      comeBackWith(driver, { error: "access_denied", error_description: "Not a member" }),
    ).rejects.toThrow("access_denied: Not a member");
  });
});
