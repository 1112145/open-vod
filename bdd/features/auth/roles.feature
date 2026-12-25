@auth @security
Feature: Users and roles
  Owners manage people, API keys and library settings. Editors manage videos.
  A role is set in the dashboard or comes from a provider's role mapping
  (identity_providers.feature); what a role allows never depends on how someone signed in.

  @v0.1
  Scenario Outline: What each role can do
    Given I am signed in as an "<role>"
    When I try to <action>
    Then the action is <result>

    Examples:
      | role   | action                                    | result  |
      | editor | upload a video                            | allowed |
      | editor | rename, move or delete a video            | allowed |
      | editor | create a collection                       | allowed |
      | editor | create an API key                         | refused |
      | editor | change the allowed origins of the library | refused |
      | editor | read the embed secret                     | refused |
      | editor | add a user                                | refused |
      | owner  | create an API key                         | allowed |
      | owner  | change the allowed origins of the library | allowed |
      | owner  | add a user                                | allowed |

  @v0.1
  Scenario: Owners invite users without needing email
    Given I am signed in as an "owner"
    When I add the user "editor@example.com" with the role "editor"
    Then I get an invitation link to copy
    And the link works once and expires after 48 hours
    And "editor@example.com" either sets a password through the link or signs in through a provider with that verified email

  @v0.1
  Scenario: The last owner cannot be removed
    Given "owner@example.com" is the only owner
    When they try to remove their account or change their role to "editor"
    Then the change is refused with error "last_owner"

  @v0.1
  Scenario: Removing a user ends their sessions
    Given "editor@example.com" is signed in
    When an owner removes "editor@example.com"
    Then all sessions of "editor@example.com" are revoked at once

  @v0.2
  Scenario: Roles apply per library
    Given "editor@example.com" is an editor of library "Training" only
    When they open the dashboard
    Then they only see library "Training"
    And the API hides library "Default" from them

  @v0.2
  Scenario: Someone can have a different role in each library
    Given "editor@example.com" is an owner of library "Training" and an editor of library "Default"
    Then they can change the settings of library "Training"
    But not those of library "Default"
    And they cannot manage users

  @v0.2
  Scenario: Library roles can come from provider groups
    Given the provider "company" maps the group "training-editors" to "editor" in library "Training"
    When a member of "training-editors" signs in through "company"
    Then they are an editor of library "Training" only
