import type { OpenVodWorld } from "../steps/world.js";
import { HttpSession } from "./http-session.js";
import { MockOidcProvider } from "./oidc-provider.js";

/** Adds an OpenID provider to the settings of the instance the scenario is going to start. */
export async function configureProvider(
  world: OpenVodWorld,
  name: string,
  settings: Record<string, string> = {},
): Promise<void> {
  if (!world.provider) {
    world.provider = new MockOidcProvider();
    await world.provider.start();
  }
  const env = world.apiEnvOverrides;
  const names = new Set((env.AUTH_PROVIDERS ?? "local").split(","));
  env.AUTH_PROVIDERS = [...names.add(name)].join(",");
  const prefix = `AUTH_${name.toUpperCase()}`;
  env[`${prefix}_DRIVER`] = "openid";
  env[`${prefix}_ISSUER_URL`] = world.provider.issuer;
  env[`${prefix}_CLIENT_ID`] = "open-vod";
  env[`${prefix}_CLIENT_SECRET`] = "a-client-secret";
  for (const [key, value] of Object.entries(settings)) env[`${prefix}_${key}`] = value;
}

/** Goes through the whole sign-in, from the button of the dashboard back to the dashboard. */
export async function completeProviderSignIn(
  world: OpenVodWorld,
  name: string,
): Promise<{ session: HttpSession; error: string | null }> {
  const session = new HttpSession(world.dashboardUrl);
  const { url } = await session.follow(
    `${world.dashboardUrl}/v1/auth/providers/${name}/login?returnTo=%2Fvideos`,
  );
  return { session, error: new URL(url).searchParams.get("error") };
}
