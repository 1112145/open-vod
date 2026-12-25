@security @playback
Feature: Playback sessions
  A viewer can only play through a short-lived session that ties
  one video, one viewer and one embedding origin together.

  Background:
    Given a library "Training" with an embed secret
    And the library allows the origin "https://learn.example.com"
    And a ready video "v1" in library "Training"

  @v0.1
  Scenario: Exchange a signed embed token for a playback session
    Given an embed token for video "v1", viewer "u-42" and watermark "u42@example.com", signed with the embed secret and expiring in 1 hour
    When the player exchanges the token
    Then a playback session is created for video "v1" and viewer "u-42"
    And the response contains a session token and a manifest URL

  @v0.1
  Scenario Outline: Bad embed tokens are refused
    Given an embed token for video "v1" that <problem>
    When the player exchanges the token
    Then the request fails with error "<error>"
    And no playback session is created

    Examples:
      | problem                       | error          |
      | is signed with another secret | invalid_token  |
      | expired 1 minute ago          | token_expired  |
      | was issued for video "v2"     | video_mismatch |

  @v0.1
  Scenario: Deleted videos cannot be played
    Given video "v1" has been deleted
    When the player exchanges a valid embed token for video "v1"
    Then the request fails with error "video_not_found"

  @v0.1
  Scenario: A server creates a session for a native app
    Given I am authenticated with an API key of library "Training"
    When I create a playback session for video "v1" and viewer "u-42"
    Then the response contains a manifest URL that plays in a native HLS player

  @v0.1
  Scenario: A revoked session stops at the next key request
    Given an active playback session for video "v1"
    When an admin revokes the session
    Then the next key request of that session fails with status 403

  @v0.2
  Scenario: Concurrent sessions per viewer are limited
    Given the library allows 2 concurrent sessions per viewer
    And viewer "u-42" has 2 active sessions
    When viewer "u-42" starts a third session
    Then the request fails with error "too_many_sessions"

  @v0.2 @e2e
  Scenario: Closing one player makes room for another
    Given the library allows 1 concurrent session per viewer
    And viewer "u-42" has video "v1" open in one tab
    When viewer "u-42" opens video "v1" in a second tab
    Then the second tab says that they already watch in another place
    When they close the first tab and try again in the second one
    Then the second tab plays the video

  @v0.2
  Scenario: A player that is gone makes room after a while
    Given the library allows 1 concurrent session per viewer
    And viewer "u-42" has 1 active session
    When the player of viewer "u-42" has not been heard of for 2 minutes
    Then viewer "u-42" can start another session
    And the first session gets no more keys

  @v0.2
  Scenario: A library has at most two embed secrets and keeps the last one
    Given the library has an embed secret with key ID "k1"
    When an owner retires "k1"
    Then the request fails with error "last_embed_secret"
    When an owner adds a new embed secret with key ID "k2"
    And an owner adds a new embed secret with key ID "k3"
    Then the request fails with error "too_many_embed_secrets"

  @v0.2
  Scenario: Rotating the embed secret does not break live embeds
    Given the library has an embed secret with key ID "k1"
    When an owner adds a new embed secret with key ID "k2"
    Then embed tokens signed with "k1" or "k2" are both accepted
    When an owner retires "k1"
    Then embed tokens signed with "k1" are refused with error "invalid_token"
