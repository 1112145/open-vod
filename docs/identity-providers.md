# Identity providers

People can sign in with any provider that speaks **OpenID Connect**. For others there are two more drivers: [OAuth 2.0](#oauth-20-without-openid-connect) and a [reverse proxy](#a-reverse-proxy-that-signs-people-in) that has already signed them in. The variables have the same names as in Directus where it has them.

## Set one up

1. At the provider, create a confidential web client with the authorization code flow and this redirect address, where `company` is the name you choose:

   ```
   https://admin.vod.example.com/v1/auth/providers/company/callback
   ```

2. Add to `.env`:

   ```sh
   AUTH_PROVIDERS=local,company
   AUTH_COMPANY_DRIVER=openid
   AUTH_COMPANY_ISSUER_URL=https://id.example.com
   AUTH_COMPANY_CLIENT_ID=open-vod
   AUTH_COMPANY_CLIENT_SECRET=…
   AUTH_COMPANY_LABEL=Sign in with Company
   AUTH_COMPANY_ROLE_MAPPING={"vod-admins":"owner","vod-editors":"editor"}
   ```

3. Restart: `docker compose up -d api`.

4. If the provider asks for allowed addresses after signing out, enter `https://admin.vod.example.com/sign-in`.

To let people in **only** through the provider, set `AUTH_DISABLE_DEFAULT=true` once it works.

## Who gets in

| Settings | Result |
| --- | --- |
| `ROLE_MAPPING` | Members of a mapped group. The strongest role wins, and it is read again at every sign-in. Everyone else is refused |
| No mapping, `ALLOW_PUBLIC_REGISTRATION=true` | **Everyone the provider knows**, with `DEFAULT_ROLE` |
| Neither | Only people an owner invited, by verified email address |

An account stays linked to the person's ID at the provider, so a new email address does not matter.

Someone who already has an account can also use another provider, if that provider has verified the same email address. An account from a provider that has not verified the address is not shared until it has, because people could register there with somebody else's address.

## Signing out and losing access

**Sign out** in the dashboard also ends the session at the provider, if it announces an `end_session_endpoint`. Otherwise the next person at the same computer could sign in again without a password.

A provider may still know the browser, for example from another application, and then signs the same person in without asking. **Sign in with another account** on the sign-in page has an OpenID Connect provider show its sign-in form anyway (`prompt=login`).

Somebody who is blocked at the provider cannot sign in any more. To also end sessions that are already open, let the provider issue refresh tokens: most want `offline_access` in the scope, and some a setting of the client.

```sh
AUTH_COMPANY_SCOPE=openid profile email offline_access
```

open-vod then asks the provider every 15 minutes, or what [`AUTH_RECHECK_INTERVAL`](configuration.md) says, while the dashboard is in use. If the provider refuses, the session ends. If the provider cannot be reached, people stay signed in and open-vod asks again a minute later. New groups count from the next sign-in.

Without refresh tokens, remove the person in **Users** as well: that ends their sessions at once.

## Variables

Each starts with `AUTH_<NAME>_`.

| Variable | Default | Meaning | In Directus |
| --- | --- | --- | --- |
| `DRIVER` | required | `openid`, `oauth2` or `header` | Same. Directus has no `header`, but `ldap` and `saml` |
| `ISSUER_URL` | required | The provider's issuer. HTTPS, except on localhost | Same name. Directus takes the full discovery address |
| `CLIENT_ID` | required | | Same |
| `CLIENT_SECRET` | | Leave empty for a public client; PKCE is always used | Same |
| `SCOPE` | `openid profile email` | | Same |
| `IDENTIFIER_KEY` | `sub` | Claim that identifies a person. Never use one that people can change | Same |
| `EMAIL_KEY` | `email` | Claim with the email address | Same |
| `ALLOW_PUBLIC_REGISTRATION` | `false` | See above | Same |
| `REQUIRE_VERIFIED_EMAIL` | `false` | Refuse everyone whose address the provider has not verified. Turn it on with `ALLOW_PUBLIC_REGISTRATION` if people choose their own address at the provider | Same |
| `TRUST_EMAIL` | `false` | Count every address as verified. Only for a provider where people cannot choose their own: otherwise anyone could take over an account by entering its address | |
| `DEFAULT_ROLE` | `editor` | Role name for open registration: `owner`, `editor`, or `member` for people who see nothing until an owner gives them a role in **Users** | `DEFAULT_ROLE_ID`, a role ID |
| `ROLE_MAPPING` | | JSON from group name to `owner` or `editor`, or to a role in one library: `{"training-editors":{"library":"training","role":"editor"}}`, with the short name of the library. Roles of several groups add up | Same name, with role IDs |
| `GROUP_CLAIM_NAME` | `groups` | Claim with the list of groups | Same |
| `SYNC_USER_INFO` | `false` | Copy name and email address at every sign-in | Same |
| `LABEL` | `Sign in with <name>` | Text on the button | Same |
| `ICON` | | `https://` address of a picture for the button | Same name, with an icon name |

`AUTH_PROVIDERS` and `AUTH_DISABLE_DEFAULT` are the same as in Directus.

Directus itself is a client, not a provider. To use the same accounts in both, connect both to one provider.

## OAuth 2.0 without OpenID Connect

The driver `oauth2` signs people in with a provider that has no issuer, such as GitHub. It needs three addresses instead of `ISSUER_URL`, and the name of the field that identifies a person:

```sh
AUTH_PROVIDERS=local,github
AUTH_GITHUB_DRIVER=oauth2
AUTH_GITHUB_AUTHORIZE_URL=https://github.com/login/oauth/authorize
AUTH_GITHUB_ACCESS_URL=https://github.com/login/oauth/access_token
AUTH_GITHUB_PROFILE_URL=https://api.github.com/user
AUTH_GITHUB_CLIENT_ID=…
AUTH_GITHUB_CLIENT_SECRET=…
AUTH_GITHUB_SCOPE=read:user user:email
AUTH_GITHUB_IDENTIFIER_KEY=id
```

`IDENTIFIER_KEY` has no default here. Choose a number or ID that never changes, not a user name. The default `SCOPE` is `email`. The other variables work as above.

OAuth 2.0 has no standard way to say that an address is verified. If the profile has no `email_verified`, invitations by email address only work with `TRUST_EMAIL=true`. GitHub only sends an address that people made public.

There is no sign-out at the provider and no check for lost access with this driver.

## A reverse proxy that signs people in

The driver `header` believes a reverse proxy that puts the person's address in a header, such as oauth2-proxy, Authelia or the proxy outpost of authentik.

```sh
AUTH_PROVIDERS=local,sso
AUTH_SSO_DRIVER=header
AUTH_SSO_TRUSTED_PROXIES=172.30.0.5
AUTH_SSO_ROLE_MAPPING={"vod-admins":"owner"}
TRUSTED_PROXIES=172.30.0.5
```

**Whoever can send this header can sign in as anyone.** Therefore:

- Do not publish the port of the API. Only your proxy may reach it.
- List the exact addresses of the proxies in both variables. The API does not start with `private` in `TRUSTED_PROXIES`, because then any other container could pretend to be the proxy. Give the proxies fixed addresses in Docker.
- The proxy has to remove these headers from what browsers send, and to set them itself.
- The player and backends use the API without signing in. Protect only the address of the dashboard with the proxy.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRUSTED_PROXIES` | required | Addresses or CIDR ranges of the proxies that sign people in |
| `EMAIL_HEADER` | `Remote-Email` | Header with the email address |
| `IDENTIFIER_HEADER` | same as `EMAIL_HEADER` | Header that identifies a person. Better an ID that never changes, if the proxy sends one |
| `NAME_HEADER` | `Remote-Name` | Header with the name |
| `GROUPS_HEADER` | `Remote-Groups` | Header with the groups, separated by `,` or `\|` |
| `TRUST_EMAIL` | `true` | The proxy only sends verified addresses |

The defaults fit Authelia. The others use different names:

| Proxy | `EMAIL_HEADER` | `IDENTIFIER_HEADER` | `NAME_HEADER` | `GROUPS_HEADER` |
| --- | --- | --- | --- | --- |
| oauth2-proxy, with `--set-xauthrequest` | `X-Auth-Request-Email` | `X-Auth-Request-User` | `X-Auth-Request-Preferred-Username` | `X-Auth-Request-Groups` |
| authentik | `X-Authentik-Email` | `X-Authentik-Uid` | `X-Authentik-Name` | `X-Authentik-Groups` |

**Sign out** ends only the session in open-vod. The proxy still knows the person.

## Access tokens for the API

A backend that already gets tokens from your provider can call the API with them, instead of an [API key](admin-guide.md#api-keys). This needs the driver `openid` and access tokens that are signed JWTs.

```sh
AUTH_COMPANY_API_AUDIENCE=https://api.vod.example.com
AUTH_COMPANY_API_SCOPE_MAPPING={"vod:playback":"playback","vod:manage":"full"}
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_AUDIENCE` | off | The `aud` a token must have. Never the client ID: the ID tokens of everyone who signs in have that one |
| `API_SCOPE_MAPPING` | required | JSON from a value in the claim to the scope of an API key |
| `API_SCOPE_CLAIM` | `scope` | Claim with a list, or with values separated by spaces |
| `API_LIBRARY` | the oldest library | Short name of the library these tokens work in |

Send the token like a key: `Authorization: Bearer <token>`. open-vod checks its signature, issuer, audience and expiry. It cannot be revoked in open-vod before it expires, so keep its lifetime short.

## Common providers

The automated tests sign in through **Keycloak** and **authentik**, set up as below. The other settings follow each product's documentation and have not been tested yet; please report what you find.

### Keycloak

```sh
AUTH_COMPANY_ISSUER_URL=https://id.example.com/realms/<realm>
```

Create an OpenID Connect client with **Client authentication** on. For groups, add a **Group Membership** mapper with the token claim name `groups` to the client's dedicated scope, and turn **Full group path** off. Otherwise names start with `/`.

To invite people by email address, their accounts need **Email verified**.

### authentik

```sh
AUTH_COMPANY_ISSUER_URL=https://id.example.com/application/o/<application>/
```

Keep the slash at the end. Choose a signing key for the provider. The default `profile` scope already contains `groups`.

Since version 2025.10, authentik says about every email address that it is not verified, so invitations do not work. Map roles, or [replace the default `email` scope mapping](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/verify-email-address/) with one that knows which addresses are verified.

### Zitadel

```sh
AUTH_COMPANY_ISSUER_URL=https://<instance>.zitadel.cloud
```

Zitadel sends roles as an object, not a list. Add an action that writes them as a list to a claim, for example `groups`, or invite people instead of mapping roles.

### Microsoft Entra ID

```sh
AUTH_COMPANY_ISSUER_URL=https://login.microsoftonline.com/<tenant-id>/v2.0
AUTH_COMPANY_GROUP_CLAIM_NAME=roles
AUTH_COMPANY_ROLE_MAPPING={"vod-admin":"owner","vod-editor":"editor"}
```

Use the ID of your tenant, never `common`. Define **App roles** with these values in the app registration and assign them to people or groups. Entra ID does not send `email_verified`, so invitations by email address do not work, and nobody can use Entra ID and another provider for one account: map roles.

### Google

```sh
AUTH_GOOGLE_ISSUER_URL=https://accounts.google.com
```

Google sends no groups, so invite people. Do not turn on `ALLOW_PUBLIC_REGISTRATION`, unless your Google Cloud project only lets in your own organisation (**Audience: Internal**): anyone with a Google account could get in.

## When it does not work

The API logs why a sign-in failed, with the provider's answer:

```sh
docker compose logs api | grep provider_sign_in_failed
```

| Message on the sign-in page | Check |
| --- | --- |
| "…has no access to this dashboard" | The person is in no mapped group, or the claim has another name |
| "Nobody has invited this account yet" | Invite this exact address, or set a mapping |
| "…has not verified your email address" | The provider sent no `email_verified: true` |
| "An account from another sign-in provider already uses…" | That provider never verified the address of the account. If it belongs to the same person, let them verify the address there and sign in with it once. If not, remove the account in **Users** |
| "…cannot be reached" | `ISSUER_URL`, and that the API container reaches it |
| "Your request did not come through the proxy…" | `AUTH_<NAME>_TRUSTED_PROXIES`, `TRUSTED_PROXIES` and the names of the headers |
| "The sign-in did not work" | The redirect address and the client secret |
