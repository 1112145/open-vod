# Identity providers

People can sign in with any provider that speaks **OpenID Connect**. The variables have the same names as in Directus.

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

To let people in **only** through the provider, set `AUTH_DISABLE_DEFAULT=true` once it works.

## Who gets in

| Settings | Result |
| --- | --- |
| `ROLE_MAPPING` | Members of a mapped group. The strongest role wins, and it is read again at every sign-in. Everyone else is refused |
| No mapping, `ALLOW_PUBLIC_REGISTRATION=true` | **Everyone the provider knows**, with `DEFAULT_ROLE` |
| Neither | Only people an owner invited, by verified email address |

An account stays linked to the person's ID at the provider, so a new email address does not matter.

Someone who already has an account can also use another provider, if that provider has verified the same email address. An account from a provider that has not verified the address is not shared until it has, because people could register there with somebody else's address.

## Variables

Each starts with `AUTH_<NAME>_`.

| Variable | Default | Meaning | In Directus |
| --- | --- | --- | --- |
| `DRIVER` | required | `openid` | Same. Directus also has `oauth2`, `ldap` and `saml` |
| `ISSUER_URL` | required | The provider's issuer. HTTPS, except on localhost | Same name. Directus takes the full discovery address |
| `CLIENT_ID` | required | | Same |
| `CLIENT_SECRET` | | Leave empty for a public client; PKCE is always used | Same |
| `SCOPE` | `openid profile email` | | Same |
| `IDENTIFIER_KEY` | `sub` | Claim that identifies a person. Never use one that people can change | Same |
| `ALLOW_PUBLIC_REGISTRATION` | `false` | See above | Same |
| `REQUIRE_VERIFIED_EMAIL` | `false` | Refuse everyone whose address the provider has not verified. Turn it on with `ALLOW_PUBLIC_REGISTRATION` if people choose their own address at the provider | Same |
| `DEFAULT_ROLE` | `editor` | Role name for open registration | `DEFAULT_ROLE_ID`, a role ID |
| `ROLE_MAPPING` | | JSON from group name to `owner` or `editor`, or to a role in one library: `{"training-editors":{"library":"training","role":"editor"}}`, with the short name of the library. Roles of several groups add up | Same name, with role IDs |
| `GROUP_CLAIM_NAME` | `groups` | Claim with the list of groups | Same |
| `SYNC_USER_INFO` | `false` | Copy name and email address at every sign-in | Same |
| `LABEL` | `Sign in with <name>` | Text on the button | Same |
| `ICON` | | `https://` address of a picture for the button | Same name, with an icon name |

`AUTH_PROVIDERS` and `AUTH_DISABLE_DEFAULT` are the same as in Directus.

Directus itself is a client, not a provider. To use the same accounts in both, connect both to one provider.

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
| "The sign-in did not work" | The redirect address and the client secret |
