@v0.2 @planned @security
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

  @e2e
  Scenario: The project's player plays protected video
    When a viewer plays video "v1" in the project's player
    Then the video plays

  Scenario: A generic downloader cannot decrypt the video
    Given a valid playlist URL of a session for video "v1"
    When a generic HLS downloader fetches the playlist, the keys and the segments
    Then the downloaded segments do not decrypt

  @e2e
  Scenario: iPhones on iOS 17.1 or later play through Managed Media Source
    Given a viewer on Safari for iOS 17.1 or later
    When the viewer plays video "v1"
    Then the video plays through hls.js on Managed Media Source

  @e2e
  Scenario: Devices without Media Source support get a clear message
    Given a viewer on Safari for iOS 16
    When the viewer opens video "v1"
    Then the player explains that this device cannot play protected video
