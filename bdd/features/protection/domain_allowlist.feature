@v0.1 @security @e2e
Feature: Play only on allowed sites
  Background:
    Given a library that allows the origin "https://learn.example.com"
    And a ready video "v1" in that library

  Scenario: The embed page tells browsers where it may be framed
    When the embed page of video "v1" is requested
    Then the response has "Content-Security-Policy: frame-ancestors https://learn.example.com"

  Scenario: Embedding on an allowed site plays
    Given a page on "https://learn.example.com" that embeds video "v1" with a valid token
    When a viewer opens the page and presses play
    Then the video plays

  Scenario: Embedding on another site is blocked by the browser
    Given a page on "https://copycat.example.net" that embeds video "v1" with a valid token
    When a viewer opens the page
    Then the browser refuses to show the player
