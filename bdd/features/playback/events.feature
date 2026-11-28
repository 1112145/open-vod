@v0.1 @playback @e2e
Feature: Player events for the host page
  The player follows the player.js protocol so existing libraries can drive it.
  setPlaybackRate is an extension to that protocol.

  Background:
    Given a host page that embeds a ready video

  Scenario: The player reports what happens
    When the viewer plays the video to the end
    Then the host page receives a "ready" event
    And then a "play" event
    And "timeupdate" events while the video plays
    And an "ended" event when the video finishes

  Scenario: The host page controls the player
    When the host page sends "setCurrentTime" with 120
    Then the video jumps to 2 minutes
    When the host page sends "pause"
    Then the video pauses

  Scenario: Playback speed can be set from the host page
    When the host page sends "setPlaybackRate" with 1.5
    Then the video plays at 1.5 times normal speed

  Scenario: An LMS records progress
    Given the host page stores the time of the latest "timeupdate" event
    When the viewer watches until 3 minutes
    Then the stored progress is between 175 and 180 seconds
