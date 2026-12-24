import { randomBytes } from "node:crypto";
import type { Page } from "playwright";
import type { OpenVodWorld } from "../steps/world.js";
import { CLIENT_SECRET } from "./providers.js";
import { stackEnv } from "./stack.js";
import { waitFor } from "./wait.js";

const PASSWORD = "correct horse battery";
const ADMIN_PASSWORD = "test-admin-password";
const ADMIN_TOKEN = "test-admin-token";

export interface ProductPerson {
  email: string;
  group: string | null;
  /** Whether the product says that this address belongs to the person. */
  isEmailVerified: boolean;
}

/** An identity provider that teams run themselves, in a container of the test stack. */
export interface IdentityProduct {
  /** Waits until the product answers, starting it when this is its first use. */
  start(world: OpenVodWorld): Promise<void>;
  /** Every scenario gets a client of its own, with this ID. */
  issuer(id: string): string;
  /** Registers open-vod as docs/identity-providers.md says, and creates the person. */
  setUp(id: string, callbackUrl: string, person: ProductPerson): Promise<void>;
  /** Fills in the product's own sign-in page. */
  signIn(page: Page, id: string, person: ProductPerson): Promise<void>;
}

const { KEYCLOAK_PORT, AUTHENTIK_PORT } = stackEnv();
const KEYCLOAK_URL = `http://localhost:${KEYCLOAK_PORT}`;
const AUTHENTIK_URL = `http://localhost:${AUTHENTIK_PORT}`;

export const newProductId = (): string => `bdd-${randomBytes(6).toString("hex")}`;

async function call<T>(url: string, token: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} answered ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** One start for the whole run, however many scenarios need the product. */
function startOnce(
  service: string,
  isReady: () => Promise<boolean>,
): (world: OpenVodWorld) => Promise<void> {
  let started: Promise<void> | undefined;
  return (world) => {
    started ??= (async () => {
      await world.runCompose(["up", "-d", service]);
      await waitFor(service, () => isReady().catch(() => false), {
        timeoutMs: 8 * 60_000,
        everyMs: 1000,
      });
    })();
    return started;
  };
}

const keycloak: IdentityProduct = {
  start: startOnce("keycloak", async () => (await fetch(`${KEYCLOAK_URL}/realms/master`)).ok),
  issuer: (id) => `${KEYCLOAK_URL}/realms/${id}`,

  async setUp(id, callbackUrl, person) {
    const res = await fetch(`${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: "admin",
        password: ADMIN_PASSWORD,
      }),
    });
    const { access_token } = (await res.json()) as { access_token: string };
    await call(`${KEYCLOAK_URL}/admin/realms`, access_token, "POST", {
      realm: id,
      enabled: true,
      groups: person.group ? [{ name: person.group }] : [],
      clients: [
        {
          clientId: id,
          // "Client authentication" in the console.
          publicClient: false,
          secret: CLIENT_SECRET,
          redirectUris: [callbackUrl],
          protocolMappers: [
            {
              name: "groups",
              protocol: "openid-connect",
              protocolMapper: "oidc-group-membership-mapper",
              config: {
                "claim.name": "groups",
                "full.path": "false",
                "id.token.claim": "true",
                "access.token.claim": "true",
                "userinfo.token.claim": "true",
              },
            },
          ],
        },
      ],
      users: [
        {
          username: person.email,
          email: person.email,
          emailVerified: person.isEmailVerified,
          firstName: "Dana",
          lastName: "Example",
          enabled: true,
          groups: person.group ? [`/${person.group}`] : [],
          credentials: [{ type: "password", value: PASSWORD, temporary: false }],
        },
      ],
    });
  },

  async signIn(page, _id, person) {
    await page.getByLabel("Username or email").fill(person.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
  },
};

const AUTHENTICATION_FLOW = "default-authentication-flow";
const AUTHORIZATION_FLOW = "default-provider-authorization-implicit-consent";
const INVALIDATION_FLOW = "default-provider-invalidation-flow";

interface AuthentikObject {
  pk: string;
  managed?: string | null;
}

function authentikApi<T>(path: string, body?: unknown): Promise<T> {
  return call(`${AUTHENTIK_URL}/api/v3${path}`, ADMIN_TOKEN, body ? "POST" : "GET", body);
}

async function findInAuthentik(path: string): Promise<AuthentikObject[]> {
  return (await authentikApi<{ results: AuthentikObject[] }>(path)).results;
}

async function findFlow(slug: string): Promise<string> {
  const [flow] = await findInAuthentik(`/flows/instances/?slug=${slug}`);
  if (!flow) throw new Error(`authentik has no flow "${slug}"`);
  return flow.pk;
}

const scopeMappings = (): Promise<AuthentikObject[]> =>
  findInAuthentik("/propertymappings/provider/scope/?page_size=100");
const signingKeys = (): Promise<AuthentikObject[]> =>
  findInAuthentik("/crypto/certificatekeypairs/?has_key=true");

const authentik: IdentityProduct = {
  start: startOnce("authentik", async () => {
    // It answers before it has created all of these.
    for (const flow of [AUTHENTICATION_FLOW, AUTHORIZATION_FLOW, INVALIDATION_FLOW]) {
      await findFlow(flow);
    }
    return (await scopeMappings()).length > 0 && (await signingKeys()).length > 0;
  }),
  issuer: (id) => `${AUTHENTIK_URL}/application/o/${id}/`,

  async setUp(id, callbackUrl, person) {
    const mappings = await scopeMappings();
    const mapping = (scope: string): string =>
      mappings.find((item) => item.managed === `goauthentik.io/providers/oauth2/scope-${scope}`)!.pk;
    const email = person.isEmailVerified
      ? (
          await authentikApi<AuthentikObject>("/propertymappings/provider/scope/", {
            name: `${id}: verified email`,
            scope_name: "email",
            expression: 'return {"email": request.user.email, "email_verified": True}',
          })
        ).pk
      : mapping("email");

    const [signingKey] = await signingKeys();
    const provider = await authentikApi<AuthentikObject>("/providers/oauth2/", {
      name: id,
      authorization_flow: await findFlow(AUTHORIZATION_FLOW),
      invalidation_flow: await findFlow(INVALIDATION_FLOW),
      client_type: "confidential",
      // Chosen already in the form of the console, but not here.
      grant_types: ["authorization_code"],
      client_id: id,
      client_secret: CLIENT_SECRET,
      redirect_uris: [{ matching_mode: "strict", url: callbackUrl }],
      signing_key: signingKey!.pk,
      property_mappings: [mapping("openid"), email, mapping("profile")],
    });
    await authentikApi("/core/applications/", { name: id, slug: id, provider: provider.pk });

    const groups: string[] = [];
    if (person.group) {
      const [group] = await findInAuthentik(`/core/groups/?name=${person.group}`);
      groups.push(
        (group ?? (await authentikApi<AuthentikObject>("/core/groups/", { name: person.group }))).pk,
      );
    }
    const user = await authentikApi<AuthentikObject>("/core/users/", {
      username: id,
      name: "Dana Example",
      email: person.email,
      groups,
    });
    await authentikApi(`/core/users/${user.pk}/set_password/`, { password: PASSWORD });
  },

  async signIn(page, id) {
    await page.getByRole("textbox", { name: "Email or Username" }).fill(id);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.getByRole("textbox", { name: "Password" }).fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
  },
};

export const identityProducts: Record<string, IdentityProduct> = { Keycloak: keycloak, authentik };
