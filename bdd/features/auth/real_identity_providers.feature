@auth @security @v0.1
Feature: Sign-in through Keycloak and authentik
  The other scenarios sign in through a small provider of their own, which answers whatever a test
  needs. These use the two products that teams run themselves, set up as
  docs/identity-providers.md says, and fill in the products' own sign-in pages.

  Scenario Outline: A group at <product> decides who gets in, and with which role
    Given "company" is <product>, and its group "vod-editors" is mapped to "editor"
    And "dana@example.com" is in the group "<group>" at <product>
    When "dana@example.com" signs in to the dashboard through <product>
    Then <result>

    Examples:
      | product   | group       | result                                                  |
      | Keycloak  | vod-editors | the dashboard opens for them as an "editor"             |
      | Keycloak  | marketing   | the sign-in page says "has no access to this dashboard" |
      | authentik | vod-editors | the dashboard opens for them as an "editor"             |
      | authentik | marketing   | the sign-in page says "has no access to this dashboard" |

  Scenario Outline: An invitation only works when <product> vouches for the address
    Given "company" is <product>, without a role mapping
    And <product> <vouches> for the address of "dana@example.com"
    And an owner invited "dana@example.com" as an "editor"
    When "dana@example.com" signs in to the dashboard through <product>
    Then <result>

    Examples:
      | product   | vouches        | result                                                      |
      | Keycloak  | vouches        | the dashboard opens for them as an "editor"                 |
      | Keycloak  | does not vouch | the sign-in page says "has not verified your email address" |
      | authentik | vouches        | the dashboard opens for them as an "editor"                 |
      | authentik | does not vouch | the sign-in page says "has not verified your email address" |

  Scenario Outline: The API's log has the answer of <product> when a sign-in fails
    Given "company" is <product>, but open-vod has a wrong client secret
    When "dana@example.com" signs in to the dashboard through <product>
    Then the sign-in page says "The sign-in did not work"
    And the API's log has the provider's answer "<answer>"

    Examples:
      | product   | answer              |
      | Keycloak  | unauthorized_client |
      | authentik | invalid_client      |
