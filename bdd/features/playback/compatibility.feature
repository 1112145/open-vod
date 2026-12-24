@v0.1 @playback @e2e @compat
Feature: Supported browsers and devices
  A release ships only when every row here passes with strict mode off.

  Scenario Outline: Encrypted playback works on <platform>
    Given a viewer on <platform>
    When the viewer plays an AES-128 protected video
    Then the video plays through <engine>
    And the watermark is over the picture

    Examples:
      | platform                    | engine        |
      | Chrome desktop              | hls.js on MSE |
      | Firefox desktop             | hls.js on MSE |
      | Safari on macOS             | hls.js on MSE |
      | Safari on iOS 17.1 or later | native HLS    |
      | Safari on iPadOS            | native HLS    |
      | Safari on iOS 16            | native HLS    |
      | Chrome on Android           | hls.js on MSE |

  Scenario Outline: Pressing play starts the video every time on <platform>
    Given a viewer on <platform>
    When the viewer opens the page and presses play 10 times
    Then the video started every time

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |

  Scenario Outline: Jumping to other parts of the video works on <platform>
    Given a viewer on <platform>
    And the viewer is watching a video of 5 minutes
    When the viewer jumps to 2 minutes
    Then the video goes on from 2 minutes
    When the viewer jumps to 30 seconds
    Then the video goes on from 30 seconds
    When the viewer jumps to 4 minutes 55 seconds
    Then the site is told that the video has ended

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |

  Scenario Outline: Watching for longer than the token is valid works on <platform>
    Given a viewer on <platform>
    And the viewer is watching a video of 5 minutes with a token that expires in 30 seconds
    When the token has expired
    Then the video has not stopped
    When the viewer jumps to 3 minutes
    Then the video goes on from 3 minutes

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |

  Scenario Outline: Coming back to a video works on <platform>
    Given a viewer on <platform>
    And the viewer stopped a video of 5 minutes at 2 minutes
    When the viewer opens the page again and presses play
    Then the video goes on from 2 minutes

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |

  Scenario Outline: Another site cannot show the player on <platform>
    Given a viewer on <platform>
    When the viewer opens a page of a site that is not allowed to embed the video
    Then the player does not appear
    When an owner allows that site and the viewer opens the page again
    Then the player appears

    Examples:
      | platform                    |
      | Chrome desktop              |
      | Firefox desktop             |
      | Safari on macOS             |
      | Safari on iOS 17.1 or later |
      | Safari on iPadOS            |
      | Safari on iOS 16            |
      | Chrome on Android           |
