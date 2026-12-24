import * as client from "openid-client";
import { AuthError } from "./errors.js";
import type {
  AuthDriver,
  ExternalIdentity,
  OpenIdProviderSettings,
  SignInRedirect,
} from "./providers.js";

function readGroups(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string");
  return [];
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Adds what an operator needs to find a wrong address or client secret. openid-client keeps the
 * provider's answer apart from its own message, and only the message is logged.
 */
function explain(error: unknown): never {
  if (!(error instanceof Error)) throw error;
  const { error: code, error_description: text } = error as Partial<client.ResponseBodyError>;
  const cause = error.cause as Response | NodeJS.ErrnoException | undefined;
  let details: string | undefined;
  if (code) details = text ? `${code}: ${text}` : code;
  else if (cause instanceof Response) details = `status ${cause.status} from ${cause.url}`;
  // Several addresses that all refuse the connection leave no message, only a code.
  else if (cause instanceof Error) details = cause.message.trim() || cause.code;
  throw details ? new Error(`${error.message}: ${details.slice(0, 500)}`, { cause: error }) : error;
}

/** OpenID Connect with the authorization code flow and PKCE, on top of openid-client. */
export class OpenIdDriver implements AuthDriver {
  private configuration: Promise<client.Configuration> | undefined;

  constructor(readonly settings: OpenIdProviderSettings) {}

  /** Discovered on first use, so a provider that is down does not stop the API from starting. */
  private getConfiguration(): Promise<client.Configuration> {
    if (!this.configuration) {
      const { issuerUrl, clientId, clientSecret } = this.settings;
      const issuer = new URL(issuerUrl);
      const execute = [client.enableNonRepudiationChecks];
      if (issuer.protocol === "http:") {
        execute.push(client.allowInsecureRequests);
      }
      const discovery = client
        .discovery(issuer, clientId, undefined, clientSecret ? undefined : client.None(), {
          execute,
          timeout: 10,
        })
        .catch(explain);
      this.configuration = discovery.then((config) => {
        if (clientSecret) {
          // Pick the method the provider supports; client_secret_basic is the default of the spec.
          const methods = config.serverMetadata().token_endpoint_auth_methods_supported;
          const usePost =
            methods !== undefined &&
            !methods.includes("client_secret_basic") &&
            methods.includes("client_secret_post");
          const authenticated = new client.Configuration(
            config.serverMetadata(),
            clientId,
            clientSecret,
            usePost
              ? client.ClientSecretPost(clientSecret)
              : client.ClientSecretBasic(clientSecret),
          );
          for (const extension of execute) extension(authenticated);
          authenticated.timeout = 10;
          return authenticated;
        }
        return config;
      });
      this.configuration.catch(() => {
        this.configuration = undefined;
      });
    }
    return this.configuration;
  }

  async beginSignIn({ callbackUrl }: { callbackUrl: string }): Promise<SignInRedirect> {
    const config = await this.getConfiguration();
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: callbackUrl,
      scope: this.settings.scope,
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
      state,
      nonce,
    });
    return { url: url.href, state: { codeVerifier, state, nonce } };
  }

  async completeSignIn(params: {
    currentUrl: URL;
    callbackUrl: string;
    state: Record<string, string>;
  }): Promise<ExternalIdentity> {
    const { codeVerifier, state, nonce } = params.state;
    if (!codeVerifier || !state || !nonce) {
      throw new AuthError("sign_in_failed", "The sign-in took too long. Try again");
    }
    const config = await this.getConfiguration();

    // openid-client sends the redirect_uri of this URL, so it must match the registered one.
    const currentUrl = new URL(params.callbackUrl);
    currentUrl.search = params.currentUrl.search;

    // Checks the state, the PKCE verifier and the ID token's signature, issuer, audience,
    // expiry and nonce. Anything wrong throws, and no session starts.
    const tokens = await client
      .authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: codeVerifier,
        expectedState: state,
        expectedNonce: nonce,
        idTokenExpected: true,
      })
      .catch(explain);
    const idToken = tokens.claims();
    if (!idToken) {
      throw new AuthError("sign_in_failed", "The provider returned no ID token");
    }

    let profile: Record<string, unknown> = { ...idToken };
    if (config.serverMetadata().userinfo_endpoint) {
      const userInfo = await client
        .fetchUserInfo(config, tokens.access_token, idToken.sub)
        .catch(explain);
      // The signed ID token wins where both carry a claim.
      profile = { ...userInfo, ...idToken };
    }

    const subject = readString(profile[this.settings.identifierKey]);
    if (!subject) {
      throw new AuthError(
        "sign_in_failed",
        `The provider sent no "${this.settings.identifierKey}" claim`,
      );
    }
    return {
      subject,
      email: readString(profile.email),
      emailVerified: profile.email_verified === true || profile.email_verified === "true",
      name: readString(profile.name) ?? readString(profile.preferred_username),
      groups: readGroups(profile[this.settings.groupClaimName]),
      profile,
    };
  }
}
