@v0.1 @playback @e2e @compat
Feature: Supported browsers and devices
  A release ships only when every row here passes with strict mode off.

  Scenario Outline: Encrypted playback works
    Given a viewer on <platform>
    When the viewer plays an AES-128 protected video
    Then the video plays through <engine>

    Examples:
      | platform                    | engine        |
      | Chrome desktop              | hls.js on MSE |
      | Firefox desktop             | hls.js on MSE |
      | Safari on macOS             | hls.js on MSE |
      | Safari on iOS 17.1 or later | native HLS    |
      | Safari on iOS 16            | native HLS    |
      | Chrome on Android           | hls.js on MSE |
