@v0.2 @playback @e2e
Feature: Captions and chapters in the player
  Viewers read along in their language and find the part they need.

  Background:
    Given a ready video with captions in English and Vietnamese and two chapters

  Scenario: Turn captions on
    Given a viewer is watching it
    Then no captions are shown
    When the viewer chooses the captions "Tiếng Việt"
    Then the player shows the caption "Xin chào các bạn"

  Scenario: The player remembers the choice
    Given a viewer has chosen the captions "English" before
    When the viewer opens the video again
    Then the player shows the caption "Hello everyone"

  Scenario: Captions cannot run code
    Given a viewer is watching it
    When the viewer chooses the captions "English"
    Then the caption keeps its text but none of its markup

  Scenario: The seek bar shows the chapters
    Given a viewer is watching it
    Then the seek bar is divided where "Practice" begins
    When the viewer points at 2 minute 30 seconds on the seek bar
    Then the player names the chapter "Practice"
