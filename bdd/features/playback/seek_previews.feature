@v0.2 @playback @e2e
Feature: Previews on the seek bar
  Small pictures show what is where before the viewer jumps.

  Scenario: The seek bar shows the moment under the pointer
    Given a viewer is watching a ready video of 5 minutes with seek previews
    When the viewer points at 1 minute 15 seconds on the seek bar
    Then the player shows the time "1:15" and the picture of that moment
