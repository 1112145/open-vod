@v0.2 @library
Feature: Captions and chapters of a video
  Editors add captions in as many languages as they like, and name the parts of a video.

  Scenario: Add captions per language
    Given a ready video "Intro"
    When I upload WebVTT captions for "en" and "vi"
    Then the video lists captions "English" and "Tiếng Việt"
    And only a playback session can read them through the player's API

  Scenario: SubRip files are converted
    Given a ready video "Intro"
    When I upload captions for "en" as a SubRip file
    Then the captions are stored as WebVTT with the same times and text

  Scenario: Captions stay when the source is replaced or the text corrected
    Given a ready video "Intro" with captions for "en"
    When I upload corrected captions for "en"
    Then the video has one set of captions for "en", with the corrected text

  Scenario Outline: Refuse captions that no player could show
    Given a ready video "Intro"
    When I upload <file> as captions for "<language>"
    Then the captions are refused with "<code>"

    Examples:
      | file                | language | code             |
      | a text without cues | en       | invalid_captions |
      | a WebVTT file       | english! | invalid_request  |

  Scenario: Store chapters in order
    Given a ready video "Intro"
    When I set the chapters "Practice" at 120 and "Welcome" at 0 seconds
    Then the video has the chapters "Welcome" at 0 and "Practice" at 120 seconds

  @dashboard @e2e
  Scenario: Add captions and chapters in the dashboard
    Given I am signed in as an "editor"
    And a ready video "Intro"
    When I open "Intro" and choose a captions file for "vi"
    And I write the chapters "0:00 Welcome" and "0:05 Practice"
    Then the video lists captions "Tiếng Việt"
    And the video has the chapters "Welcome" at 0 and "Practice" at 5 seconds
