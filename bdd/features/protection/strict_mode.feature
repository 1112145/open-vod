@v0.2 @security
Feature: Strict mode
  With strict mode on, the key server returns a key wrapped for the session.
  Only the project's player can unwrap it, so generic downloaders that replay
  the playlist get a useless key.

  Background:
    Given a library with strict mode turned on
    And a ready video "v1" in that library

  Scenario: The key leaves the server wrapped
    Given an active playback session for video "v1"
    When the player requests a key of video "v1"
    Then the response is not the raw content key
    And it unwraps to the content key with the session's secret
    And the secret of another session does not unwrap it

  @e2e
  Scenario: The project's player plays protected video
    When a viewer plays video "v1" in the project's player
    Then the video plays
    And it plays on after a jump

  Scenario: A generic downloader cannot decrypt the video
    Given a valid playlist URL of a session for video "v1"
    When a generic HLS downloader fetches the playlist, the keys and the segments
    Then the downloaded segments do not decrypt

  Scenario: An owner turns strict mode on
    When an owner turns strict mode on in the settings of library "Training"
    Then the keys of new sessions in library "Training" are wrapped
    But a session that was already open keeps getting keys it can use

  @e2e @compat
  Scenario Outline: Protected video plays through hls.js on <platform>
    Given a viewer on <platform>
    When the viewer plays the video in strict mode
    Then the video plays through hls.js on MSE
    When the viewer jumps to 2 minutes
    Then the video goes on from 2 minutes

    Examples:
      | platform                    |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Chrome on Android           |

  @e2e @compat
  Scenario Outline: Devices without Media Source support get a clear message on <platform>
    Given a viewer on <platform>
    When the viewer opens the video in strict mode
    Then the player explains that this device cannot play protected video

    Examples:
      | platform         |
      | Safari on iOS 16 |
