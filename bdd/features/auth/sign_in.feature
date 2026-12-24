@auth @security
Feature: Dashboard sign-in
  People sign in to the dashboard with their own account; API keys are for
  machines and never live in the browser. This file covers the built-in "local"
  provider (email and password) and the sessions that every provider shares;
  other providers are in identity_providers.feature. By default a session expires
  after 24 hours without use and 14 days after sign-in; both limits are configurable.

  @v0.1
  Scenario: A fresh install has no default account
    Given a fresh install with no users
    When someone opens the dashboard
    Then the dashboard explains the two ways to get the first owner: the CLI, or a provider's role mapping
    And there is no web form to create the first account

  @v0.1
  Scenario: The operator creates the first owner
    Given a fresh install with no users
    When the operator creates the owner "owner@example.com" with the CLI
    Then "owner@example.com" can sign in to the dashboard

  @v0.1
  Scenario: Sign in with email and password
    Given a user "editor@example.com" with the password "correct horse battery"
    When they sign in with that email and password
    Then they see the video list
    And the session cookie is HttpOnly, Secure and SameSite=Lax
    And the session token is stored on the server only as a hash

  @v0.1
  Scenario Outline: Failed sign-ins give no hint
    When someone signs in as "<email>" with a wrong password
    Then the error says "Email or password is incorrect"

    Examples:
      | email              |
      | editor@example.com |
      | nobody@example.com |

  @v0.1
  Scenario: Repeated failures lock the account for a while
    Given a user "editor@example.com"
    When 5 sign-ins as "editor@example.com" with a wrong password fail within 15 minutes
    Then sign-ins as "editor@example.com" are refused for 15 minutes, even with the right password

  @v0.1
  Scenario: Idle sessions expire
    Given "editor@example.com" signed in and has been idle for 25 hours
    When they open the dashboard
    Then they are asked to sign in again

  @v0.1
  Scenario: Sessions have a maximum age
    Given "editor@example.com" signed in 15 days ago and used the dashboard every day since
    When they open the dashboard
    Then they are asked to sign in again

  @v0.1
  Scenario: Signing out ends the session on the server
    Given "editor@example.com" is signed in
    When they sign out
    Then their session is revoked on the server
    And a request that reuses the old session cookie is refused

  @v0.1
  Scenario: Changing the password signs out other sessions
    Given "editor@example.com" is signed in on two browsers
    When they change their password in the first browser
    Then the session in the second browser is revoked

  @v0.1
  Scenario: Requests from another origin are refused
    Given "editor@example.com" is signed in
    When a page on another origin sends a request that changes data with their session cookie
    Then the response status is 403

  @v0.1
  Scenario: Passwords have a minimum length
    When a user sets a password shorter than 12 characters
    Then the password is refused

  @v0.1
  Scenario: The operator resets a password with the CLI
    Given "editor@example.com" forgot their password
    When the operator resets it with the CLI
    Then the CLI prints a one-time link for "editor@example.com" to set a new password
    And all sessions of "editor@example.com" are revoked

  @v0.2
  Scenario: Two-factor authentication with TOTP
    Given "owner@example.com" signs in with a password and has turned on two-factor authentication
    When they sign in with the right password
    Then they are asked for a code from their authenticator app
    And they are signed in only after entering a valid code
    And no code works twice

  @v0.2
  Scenario: Someone who lost their device can still get in
    Given "editor@example.com" has turned on two-factor authentication
    Then each recovery code signs them in once
    And an owner can reset their two-factor authentication
    And the operator can reset it with the CLI

  @v0.2
  Scenario: A new password does not get around two-factor authentication
    Given "editor@example.com" has turned on two-factor authentication
    When they choose a new password through a reset link
    Then they are not signed in without a code

  @v0.2
  Scenario: Owners can require two-factor authentication for password sign-in
    Given an owner requires two-factor authentication for everyone who signs in with a password
    When "editor@example.com" signs in with a password without having set it up
    Then they must set up two-factor authentication before using the dashboard

  @v0.2 @planned
  Scenario: Password reset by email
    Given SMTP is configured
    When someone asks for a password reset for "editor@example.com"
    Then "editor@example.com" receives a link that works once and expires after 30 minutes
    And the response is the same whether or not the email belongs to a user
