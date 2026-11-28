@v0.1 @playback @e2e
Feature: Player controls
  Background:
    Given a viewer is watching a ready video with renditions 360p, 720p and 1080p

  Scenario: Quality is automatic by default and can be chosen
    When the viewer opens the quality menu
    Then the menu shows "Auto", "1080p", "720p" and "360p"
    And "Auto" is selected
    When the viewer chooses "720p"
    Then the player only loads 720p segments

  Scenario Outline: Playback speed
    When the viewer sets the speed to <speed>
    Then the video plays at <speed> times normal speed

    Examples:
      | speed |
      | 0.5   |
      | 1.25  |
      | 2     |

  Scenario: The player remembers where the viewer stopped
    Given the viewer stopped the video at 4 minutes 10 seconds
    When the same viewer opens the same video again
    Then playback starts at 4 minutes 10 seconds

  Scenario: The host page can choose the start time
    Given the viewer stopped the video at 4 minutes 10 seconds
    When the host page embeds the video with a start time of 60 seconds
    Then playback starts at 1 minute

  Scenario: Keyboard control
    When the viewer presses Space
    Then the video pauses
    When the viewer presses Space again
    Then the video plays

  Scenario Outline: Interface language
    When the host page embeds the video with language "<lang>"
    Then the player interface is in <language>

    Examples:
      | lang | language   |
      | vi   | Vietnamese |
      | en   | English    |
