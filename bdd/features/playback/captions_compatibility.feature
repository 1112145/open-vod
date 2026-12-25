@v0.2 @playback @e2e @compat
Feature: Captions on supported browsers and devices

  Scenario Outline: Captions appear on <platform>
    Given a viewer on <platform>
    And the viewer is watching a video of 5 minutes with captions
    When the viewer turns captions on
    Then the player shows the captions of that moment
    When the viewer jumps to 3 minutes
    Then the player shows the captions of 3 minutes

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |
