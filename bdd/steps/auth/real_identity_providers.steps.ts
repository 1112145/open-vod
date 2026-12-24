import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { Role } from "@open-vod/core";
import { ensureInstance, openDashboard } from "../../support/accounts.js";
import {
  type IdentityProduct,
  identityProducts,
  newProductId,
  type ProductPerson,
} from "../../support/identity-products.js";
import { addProviderSettings } from "../../support/providers.js";
import type { OpenVodWorld } from "../world.js";

interface ProductWorld extends OpenVodWorld {
  product: IdentityProduct;
  productId: string;
  person: ProductPerson;
}

/** authentik creates its database at the first start, which takes minutes on a small computer. */
const FIRST_START = { timeout: 10 * 60_000 };

async function useProduct(
  world: ProductWorld,
  name: string,
  settings: Record<string, string> = {},
): Promise<void> {
  world.product = identityProducts[name]!;
  world.productId = newProductId();
  world.person = { email: "", group: null, isEmailVerified: true };
  addProviderSettings(world, "company", {
    ISSUER_URL: world.product.issuer(world.productId),
    CLIENT_ID: world.productId,
    ...settings,
  });
  // Both at once, because each of them takes a while.
  await Promise.all(Object.values(identityProducts).map((product) => product.start(world)));
}

Given(
  /^"company" is (Keycloak|authentik), and its group "([^"]+)" is mapped to "([^"]+)"$/,
  FIRST_START,
  async function (this: ProductWorld, name: string, group: string, role: Role) {
    await useProduct(this, name, { ROLE_MAPPING: JSON.stringify({ [group]: role }) });
  },
);

Given(
  /^"company" is (Keycloak|authentik), without a role mapping$/,
  FIRST_START,
  async function (this: ProductWorld, name: string) {
    await useProduct(this, name);
  },
);

Given(
  /^"company" is (Keycloak|authentik), but open-vod has a wrong client secret$/,
  FIRST_START,
  async function (this: ProductWorld, name: string) {
    await useProduct(this, name, { CLIENT_SECRET: "another-secret" });
  },
);

Given(
  /^"([^"]+)" is in the group "([^"]+)" at (?:Keycloak|authentik)$/,
  function (this: ProductWorld, email: string, group: string) {
    Object.assign(this.person, { email, group });
  },
);

Given(
  /^(?:Keycloak|authentik) (vouches|does not vouch) for the address of "([^"]+)"$/,
  function (this: ProductWorld, vouches: string, email: string) {
    Object.assign(this.person, { email, isEmailVerified: vouches === "vouches" });
  },
);

When(
  /^"([^"]+)" signs in to the dashboard through (?:Keycloak|authentik)$/,
  async function (this: ProductWorld, email: string) {
    this.person.email = email;
    await ensureInstance(this);
    await this.product.setUp(
      this.productId,
      `${this.dashboardUrl}/v1/auth/providers/company/callback`,
      this.person,
    );
    const page = await openDashboard(this, { path: "/sign-in" });
    await page.getByRole("link", { name: "Sign in with company" }).click();
    await this.product.signIn(page, this.productId, this.person);
    await page.waitForURL((url) => url.origin === this.dashboardUrl);
  },
);

Then(
  "the dashboard opens for them as an {string}",
  async function (this: ProductWorld, role: Role) {
    const page = this.page!;
    await page.waitForURL(`${this.dashboardUrl}/libraries/default/videos`);
    await page.getByRole("heading", { name: "Videos" }).waitFor();
    const res = await page.context().request.get(`${this.dashboardUrl}/v1/auth/session`);
    const { user } = (await res.json()) as { user: { email: string; role: Role } };
    assert.deepEqual([user.email, user.role], [this.person.email, role]);
  },
);

Then("the sign-in page says {string}", async function (this: ProductWorld, text: string) {
  await this.page!.getByRole("alert").getByText(text).waitFor();
  assert.equal(new URL(this.page!.url()).pathname, "/sign-in");
});

Then("the API's log has the provider's answer {string}", function (this: ProductWorld, text: string) {
  const line = this.apiOutput.split("\n").find((item) => item.includes('"provider_sign_in_failed"'));
  assert.match((JSON.parse(line ?? "{}") as { error: string }).error, new RegExp(`\\b${text}\\b`));
});
