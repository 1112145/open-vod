@v0.1 @security
Feature: Key delivery
  The content key is the only secret that reaches viewers. It leaves the server
  only through this endpoint, and only for a valid session.

  Background:
    Given an active playback session for video "v1"
    And the player origin is "https://player.example.com"

  Scenario: A valid session gets the key
    When the player requests a key of video "v1" with its session token
    Then the response is 16 bytes of type "application/octet-stream"
    And the response has "Cache-Control: no-store"
    And the response allows the origin "https://player.example.com" and no other

  Scenario Outline: Key requests that are refused
    When the player requests a key <case>
    Then the response status is <status>
    And no key bytes are returned

    Examples:
      | case                                         | status |
      | without a token                              | 401    |
      | with an expired session token                | 401    |
      | of another video with this session token     | 403    |
      | after the session was revoked                | 403    |
      | more often than the per-session limit allows | 429    |

  Scenario: Key requests are logged for abuse detection
    When the player requests a key of video "v1" with its session token
    Then the request is logged with the session ID, IP address and user agent
