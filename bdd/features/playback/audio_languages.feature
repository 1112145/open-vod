@v1.0 @playback @e2e
Feature: Sound in several languages
  A source can have several sound tracks, such as the original and a dubbed one. Viewers choose.

  Background:
    Given a ready video with sound in English and Vietnamese

  Scenario: Every language is protected like the video
    Then the master playlist offers the sound "English" and "Tiếng Việt"
    And the video lists the sound "English" and "Tiếng Việt"
    And the segments of the Vietnamese sound are encrypted

  Scenario: Choose a language
    When a viewer plays it
    Then they hear the English sound
    When they choose the sound "Tiếng Việt"
    Then they hear the Vietnamese sound
    When they choose the sound "English"
    Then they hear the English sound

  Scenario: The player remembers the choice
    Given a viewer plays it
    And they choose the sound "Tiếng Việt"
    When they open it again
    Then they hear the Vietnamese sound

  Scenario: The page can ask for a language
    When a viewer plays it on a page in "vi"
    Then they hear the Vietnamese sound

  Scenario: Renewing the keys keeps every language
    When its keys are renewed
    And a viewer plays it
    And they choose the sound "Tiếng Việt"
    Then they hear the Vietnamese sound
