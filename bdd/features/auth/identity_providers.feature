@auth @security
Feature: Identity providers
  Every way to sign in is a provider. Providers are listed in AUTH_PROVIDERS and
  set up with AUTH_<NAME>_* variables, named as in Directus. The built-in "local"
  provider (email and password) is one of them and can be turned off with
  AUTH_DISABLE_DEFAULT. v0.1 ships the "local" and "openid" drivers; "oauth2" and
  "header" come in v0.2. A role mapping uses open-vod role names, not IDs.

  Background:
    Given a provider "company" with the driver "openid" and the issuer "https://id.example.com"

  @v0.1
  Scenario: The sign-in page shows every configured provider
    Given a provider "google" with the driver "openid"
    When someone opens the sign-in page
    Then they see the buttons "Sign in with company" and "Sign in with google"
    And they see the email and password form

  @v0.1
  Scenario: Local sign-in can be turned off
    Given AUTH_DISABLE_DEFAULT is "true"
    When someone opens the sign-in page
    Then they only see the buttons "Sign in with company" and "Sign in with another account"
    And a sign-in with an email and a password through the API is refused

  @v0.1
  Scenario: OpenID Connect sign-in is checked end to end
    When "dana@example.com" signs in through "company"
    Then the authorization request carries a PKCE code challenge, a state and a nonce
    And the ID token's signature, issuer, audience and nonce are checked before a session starts
    And the session that starts is the same kind as after a local sign-in

  @v0.1
  Scenario Outline: Members of mapped groups get in with the mapped role
    Given the provider "company" maps the group "vod-admins" to "owner" and "vod-editors" to "editor"
    And no account exists yet for the person signing in
    When a person whose groups claim holds "<groups>" signs in through "company"
    Then <result>

    Examples:
      | groups                  | result                                       |
      | vod-admins              | an account with the role "owner" is created  |
      | vod-editors             | an account with the role "editor" is created |
      | vod-editors, vod-admins | an account with the role "owner" is created  |
      | marketing               | the sign-in is refused with error "no_role"  |

  @v0.1
  Scenario: Open registration gives everyone the default role
    Given the provider "company" has no role mapping
    And it allows public registration with the default role "editor"
    When a person signs in through "company" for the first time
    Then an account with the role "editor" is created for them

  @v1.0
  Scenario: Open registration without access until an owner grants it
    Given the provider "company" has no role mapping
    And it allows public registration with the default role "member"
    When a person signs in through "company" for the first time
    Then an account with the role "member" is created for them
    And the dashboard tells them to ask an owner for a role in a library

  @v0.1
  Scenario Outline: Without a mapping or open registration, only invited people get in
    Given the provider "company" has no role mapping and does not allow public registration
    And an owner invited "dana@example.com" as an "editor"
    When "dana@example.com" signs in through "company" with email_verified "<verified>"
    Then <result>

    Examples:
      | verified | result                                                  |
      | true     | an account with the role "editor" is created and linked |
      | false    | the sign-in is refused with error "email_not_verified"  |

  @v0.1
  Scenario: Accounts stay linked to the provider's subject, not to the email
    Given the account of "dana@example.com" is linked to the subject "u-123" at "company"
    When the provider reports the email "dana@new.example.com" for the subject "u-123"
    Then they sign in to the same account
    And no second account is created

  @v0.1
  Scenario Outline: Two providers only share an account when both verified its address
    Given a provider "partner" with the driver "openid"
    And "dana@example.com" has an account <origin>
    When "dana@example.com" signs in through "partner" with email_verified "<verified>"
    Then <result>

    Examples:
      | origin                                                 | verified | result                                                 |
      | with a password                                        | true     | they sign in to the same account                       |
      | with a password                                        | false    | the sign-in is refused with error "email_not_verified" |
      | through "company", which verified the address          | true     | they sign in to the same account                       |
      | through "company", which did not verify the address    | true     | the sign-in is refused with error "email_taken"        |
      | through "company", which verified the address later on | true     | they sign in to the same account                       |

  @v0.1
  Scenario: The provider stays the source of truth for mapped roles
    Given the provider "company" has a role mapping
    And "dana@example.com" is an "owner" through the group "vod-admins"
    When "dana@example.com" leaves "vod-admins", joins "vod-editors" and signs in again
    Then their role is "editor"
    And the dashboard shows the role as managed by "company" and does not let an owner change it

  @v0.1
  Scenario: An instance without local sign-in gets its first owner from the provider
    Given AUTH_DISABLE_DEFAULT is "true"
    And the provider "company" maps the group "vod-admins" to "owner"
    And the instance has no users
    When a member of "vod-admins" signs in through "company"
    Then they become the first owner, with no CLI step

  @v0.2
  Scenario: OAuth 2.0 providers without OpenID Connect
    Given a provider "github" with the driver "oauth2" and its authorize, access and profile URLs
    When "dana@example.com" signs in through "github"
    Then the account is found by the profile field named in AUTH_GITHUB_IDENTIFIER_KEY

  @v0.2
  Scenario Outline: Sign-in through a trusted reverse proxy
    Given a provider "proxy" with the driver "header" that trusts the header "Remote-Email" from 10.0.0.0/8 only
    When a request from <ip> carries the header "Remote-Email: dana@example.com"
    Then <result>

    Examples:
      | ip          | result                                 |
      | 10.0.0.5    | "dana@example.com" gets a session      |
      | 203.0.113.9 | the request is refused with status 401 |

  @v0.2
  Scenario: Signing out also ends the session at the provider
    Given "dana@example.com" signed in through "company"
    When they sign out of the dashboard
    Then they are sent to the provider's end-session endpoint

  @v1.0
  Scenario: Somebody else signs in at a provider that still knows the last person
    Given "dana@example.com" signed in through "company"
    When somebody chooses "Sign in with another account" on the sign-in page
    Then the provider is asked to show its sign-in form again

  @v0.2
  Scenario: Access ends soon after the provider disables someone
    Given "dana@example.com" signed in through "company" and the provider issued a refresh token
    When the provider disables the account of "dana@example.com"
    Then their dashboard session ends within 15 minutes

  @v0.2
  Scenario: A provider that is down does not sign everyone out
    Given "dana@example.com" signed in through "company" and the provider issued a refresh token
    When the provider is down when the next check is due
    Then they stay signed in

  @v0.2
  Scenario: A backend calls the API with an access token from a provider
    Given the provider "company" is trusted for API calls with the audience "open-vod"
    And its claim "vod_scope" with the value "playback" maps to the API scope "playback"
    When a backend calls the API with an access token from "company" for the audience "open-vod" and "vod_scope" "playback"
    Then it can create playback sessions
    But deleting a video is refused with status 403
    And an access token for another audience, or an expired one, is refused with status 401
