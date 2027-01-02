import { createRemoteJWKSet, decodeJwt, errors as joseErrors, jwtVerify } from "jose";
import * as client from "openid-client";
import { AuthError } from "./errors.js";
import { explainProviderError, readIdentity } from "./profile.js";
import type {
  ApiTokenClaims,
  AuthDriver,
  ExternalIdentity,
  OpenIdProviderSettings,
  SignInRedirect,
} from "./providers.js";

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
        .catch(explainProviderError);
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

  async beginSignIn({
    callbackUrl,
    askAgain = false,
  }: {
    callbackUrl: string;
    askAgain?: boolean;
  }): Promise<SignInRedirect> {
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
      ...(askAgain && { prompt: "login" }),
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
      .catch(explainProviderError);
    const idToken = tokens.claims();
    if (!idToken) {
      throw new AuthError("sign_in_failed", "The provider returned no ID token");
    }

    let profile: Record<string, unknown> = { ...idToken };
    if (config.serverMetadata().userinfo_endpoint) {
      const userInfo = await client
        .fetchUserInfo(config, tokens.access_token, idToken.sub)
        .catch(explainProviderError);
      // The signed ID token wins where both carry a claim.
      profile = { ...userInfo, ...idToken };
    }

    return {
      ...readIdentity(this.settings, profile),
      idToken: tokens.id_token,
      refreshToken: tokens.refresh_token,
    };
  }

  async endSessionUrl(params: { idToken: string; returnUrl: string }): Promise<string | null> {
    const config = await this.getConfiguration();
    if (!config.serverMetadata().end_session_endpoint) return null;
    return client.buildEndSessionUrl(config, {
      id_token_hint: params.idToken,
      post_logout_redirect_uri: params.returnUrl,
    }).href;
  }

  async refresh(refreshToken: string): Promise<string | null> {
    const config = await this.getConfiguration();
    try {
      const tokens = await client.refreshTokenGrant(config, refreshToken);
      return tokens.refresh_token ?? refreshToken;
    } catch (error) {
      // The answer for someone who was disabled, signed out there or lost their access.
      if (error instanceof client.ResponseBodyError && error.error === "invalid_grant") return null;
      return explainProviderError(error);
    }
  }

  private keys: ReturnType<typeof createRemoteJWKSet> | undefined;

  async verifyApiToken(token: string): Promise<ApiTokenClaims | null> {
    const { api } = this.settings;
    if (!api) return null;
    const config = await this.getConfiguration();
    const { issuer, jwks_uri: jwksUri } = config.serverMetadata();
    let claimedIssuer: string | undefined;
    try {
      claimedIssuer = decodeJwt(token).iss;
    } catch {
      return null;
    }
    if (claimedIssuer !== issuer || !jwksUri) return null;

    // Kept in memory, and fetched again when a token is signed with a key that is not there yet.
    this.keys ??= createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: 10_000 });
    try {
      const { payload } = await jwtVerify(token, this.keys, {
        issuer,
        audience: api.audience,
        // Never a shared secret: whoever can check such a token could also make one.
        algorithms: ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA", "Ed25519"],
        requiredClaims: ["sub", "exp"],
        clockTolerance: 10,
      });
      const claim = payload[api.scopeClaim];
      const values = (Array.isArray(claim) ? claim : String(claim ?? "").split(" ")).filter(
        (value) => typeof value === "string" && Object.hasOwn(api.scopeMapping, value),
      ) as string[];
      const scopes = values.map((value) => api.scopeMapping[value]!);
      const scope = scopes.includes("full") ? "full" : (scopes[0] ?? null);
      return { subject: payload.sub!, scope };
    } catch (error) {
      // Keys that could not be fetched say nothing about the token.
      if (error instanceof joseErrors.JWKSTimeout || !(error instanceof joseErrors.JOSEError)) {
        throw error;
      }
      throw new AuthError("invalid_api_token", "This access token is not valid here or has expired");
    }
  }
}
