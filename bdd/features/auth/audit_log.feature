@v0.2 @planned @auth @security
Feature: Audit log
  Owners can see who did what, from where and when.

  Scenario Outline: Sensitive actions are recorded
    When <action>
    Then the audit log records who did it, what they did, when and from which IP address

    Examples:
      | action                                 |
      | a user signs in                        |
      | a sign-in fails                        |
      | an owner creates or revokes an API key |
      | an owner changes library settings      |
      | an owner adds or removes a user        |
      | a video is deleted                     |

  Scenario: Only owners can read the audit log
    Given I am signed in as an "editor"
    When I open the audit log
    Then access is refused

  Scenario: Audit entries cannot be changed
    When anyone tries to change or delete an audit entry through the API
    Then the request is refused
