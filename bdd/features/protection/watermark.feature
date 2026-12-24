@security @playback @e2e
Feature: Dynamic watermark
  The watermark does not stop screen recording; it makes a leaked recording traceable.

  Background:
    Given an embed token for video "v1" with watermark "u42@example.com"

  @v0.1
  Scenario: The watermark shows the text from the signed token
    When the viewer plays video "v1"
    Then "u42@example.com" is shown over the video

  @v0.1
  Scenario: The watermark text cannot be changed from the URL
    When the viewer opens the embed URL with an extra parameter "wm=someone-else"
    Then "u42@example.com" is shown over the video
    And "someone-else" is not shown

  @v0.1
  Scenario: The watermark moves
    When the viewer plays video "v1" for 30 seconds
    Then the watermark has been shown in at least 3 different positions

  @v0.2 @planned
  Scenario: Removing the watermark from the page brings it back
    Given the viewer is playing video "v1"
    When the watermark element is removed with the browser's developer tools
    Then the watermark is shown again within 1 second
