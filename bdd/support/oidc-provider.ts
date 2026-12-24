import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export interface ProviderPerson {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  groups?: string[];
}

/** Ways to break the ID token, to prove that the check exists. */
export type Tampering = "signature" | "issuer" | "audience" | "nonce" | "pkce";

async function readBody(req: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of req) body += String(chunk);
  return body;
}

/** A small OpenID Connect provider that signs in whoever the scenario says, without a form. */
export class MockOidcProvider {
  person: ProviderPerson = { sub: "u-1" };
  tampering: Tampering | undefined;
  authorizations: URLSearchParams[] = [];
  tokenRequests: URLSearchParams[] = [];
  private server: Server | undefined;
  private readonly codes = new Map<string, { person: ProviderPerson; params: URLSearchParams }>();
  issuer = "";

  async start(): Promise<void> {
    const key = await generateKeyPair("RS256", { extractable: true });
    const otherKey = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(key.publicKey)), kid: "k1", alg: "RS256", use: "sig" };

    const server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? "/", this.issuer);
        const json = (status: number, value: unknown): void => {
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        };
        if (url.pathname === "/.well-known/openid-configuration") {
          json(200, {
            issuer: this.issuer,
            authorization_endpoint: `${this.issuer}/authorize`,
            token_endpoint: `${this.issuer}/token`,
            jwks_uri: `${this.issuer}/jwks`,
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            code_challenge_methods_supported: ["S256"],
          });
        } else if (url.pathname === "/jwks") {
          json(200, { keys: [jwk] });
        } else if (url.pathname === "/authorize") {
          this.authorizations.push(url.searchParams);
          const code = randomUUID();
          this.codes.set(code, { person: { ...this.person }, params: url.searchParams });
          const back = new URL(url.searchParams.get("redirect_uri")!);
          back.searchParams.set("code", code);
          back.searchParams.set("state", url.searchParams.get("state") ?? "");
          res.writeHead(302, { location: back.href }).end();
        } else if (url.pathname === "/token") {
          const form = new URLSearchParams(await readBody(req));
          this.tokenRequests.push(form);
          const grant = this.codes.get(form.get("code") ?? "");
          this.codes.delete(form.get("code") ?? "");
          const challenge = createHash("sha256")
            .update(form.get("code_verifier") ?? "")
            .digest("base64url");
          if (!grant || challenge !== grant.params.get("code_challenge")) {
            json(400, { error: "invalid_grant" });
            return;
          }
          const { sub, ...claims } = grant.person;
          const nonce = this.tampering === "nonce" ? "another-nonce" : grant.params.get("nonce");
          const idToken = await new SignJWT({ ...claims, nonce })
            .setProtectedHeader({ alg: "RS256", kid: "k1" })
            .setSubject(sub)
            .setIssuer(this.tampering === "issuer" ? "https://evil.example.net" : this.issuer)
            .setAudience(this.tampering === "audience" ? "another-client" : "open-vod")
            .setIssuedAt()
            .setExpirationTime("5m")
            .sign(this.tampering === "signature" ? otherKey.privateKey : key.privateKey);
          json(200, { access_token: randomUUID(), token_type: "Bearer", expires_in: 300, id_token: idToken });
        } else {
          json(404, {});
        }
      })().catch((error: unknown) => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    this.server = server;
    this.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((done) => (this.server ? this.server.close(() => done()) : done()));
    this.server = undefined;
  }
}
