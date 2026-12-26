@v1.0 @library
Feature: Titles in several languages
  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  Scenario: Give a video a title per language
    Given a ready video "Introduction"
    When I set its title for "vi" to "Giới thiệu"
    Then the video has the title "Giới thiệu" for "vi"
    And the usual title is still "Introduction"

  Scenario: The search finds a video by any of its titles
    Given a ready video "Introduction"
    When I set its title for "vi" to "Giới thiệu khoá học"
    And I search for "khoa hoc gioi"
    Then the results include "Introduction"
    But a search for "vi" finds nothing

  Scenario: Refuse a title for something that is no language
    Given a ready video "Introduction"
    When I set its title for "english!" to "Introduction"
    Then the title is refused with "invalid_request"

  @playback @e2e
  Scenario Outline: The player shows the title of the viewer's language
    Given a ready video "Introduction"
    And I set its title for "vi" to "Giới thiệu"
    When a viewer opens it with the language "<lang>"
    Then the page of the player is called "<title>"

    Examples:
      | lang  | title        |
      | vi-VN | Giới thiệu   |
      | en    | Introduction |
