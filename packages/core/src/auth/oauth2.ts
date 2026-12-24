import * as client from "openid-client";
import { AuthError } from "./errors.js";
import { explainProviderError, readIdentity } from "./profile.js";
import type {
  AuthDriver,
  ExternalIdentity,
  OAuth2ProviderSettings,
  SignInRedirect,
} from "./providers.js";

const TIMEOUT_SECONDS = 10;

/** OAuth 2.0 without OpenID Connect: who someone is comes from the provider's profile address. */
export class OAuth2Driver implements AuthDriver {
  private readonly configuration: client.Configuration;

  constructor(readonly settings: OAuth2ProviderSettings) {
    this.configuration = new client.Configuration(
      {
        // Only a name here: without ID tokens there is no issuer to check.
        issuer: new URL(settings.authorizeUrl).origin,
        authorization_endpoint: settings.authorizeUrl,
        token_endpoint: settings.accessUrl,
      },
      settings.clientId,
      undefined,
      settings.clientSecret ? client.ClientSecretPost(settings.clientSecret) : client.None(),
    );
    this.configuration.timeout = TIMEOUT_SECONDS;
    // Allowed by the settings only on localhost or outside production.
    if ([settings.accessUrl, settings.profileUrl].some((url) => url.startsWith("http:"))) {
      client.allowInsecureRequests(this.configuration);
    }
  }

  async beginSignIn({ callbackUrl }: { callbackUrl: string }): Promise<SignInRedirect> {
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const url = client.buildAuthorizationUrl(this.configuration, {
      redirect_uri: callbackUrl,
      scope: this.settings.scope,
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
      state,
    });
    return { url: url.href, state: { codeVerifier, state } };
  }

  async completeSignIn(params: {
    currentUrl: URL;
    callbackUrl: string;
    state: Record<string, string>;
  }): Promise<ExternalIdentity> {
    const { codeVerifier, state } = params.state;
    if (!codeVerifier || !state) {
      throw new AuthError("sign_in_failed", "The sign-in took too long. Try again");
    }
    // openid-client sends the redirect_uri of this URL, so it must match the registered one.
    const currentUrl = new URL(params.callbackUrl);
    currentUrl.search = params.currentUrl.search;
    const tokens = await client
      .authorizationCodeGrant(this.configuration, currentUrl, {
        pkceCodeVerifier: codeVerifier,
        expectedState: state,
      })
      .catch(explainProviderError);

    const res = await fetch(this.settings.profileUrl, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${tokens.access_token}`,
        "user-agent": "open-vod",
      },
      signal: AbortSignal.timeout(TIMEOUT_SECONDS * 1000),
    }).catch(explainProviderError);
    if (!res.ok) throw new Error(`The profile address answered with status ${res.status}`);
    const profile: unknown = await res.json();
    if (typeof profile !== "object" || profile === null) {
      throw new Error("The profile address did not answer with a JSON object");
    }
    return readIdentity(this.settings, profile as Record<string, unknown>);
  }
}
