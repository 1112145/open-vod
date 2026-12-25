@v0.1 @playback @e2e
Feature: Embed the player
  Background:
    Given a library that allows the origin "https://learn.example.com"
    And a ready video "v1" in that library

  Scenario: Embed with an iframe
    Given a page on "https://learn.example.com" with this iframe:
      """
      <iframe src="https://player.example.com/embed/{library}/v1?token={token}"
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowfullscreen
              height="600px"
              style="display: block; width: 100%; border: 0;"></iframe>
      """
    When a viewer opens the page and presses play
    Then the video plays

  Scenario: A video that is still processing
    Given a video "v2" with status "processing" in that library
    When a viewer opens the embed of video "v2"
    Then the player says the video is being processed

  Scenario: The token is refreshed without stopping playback
    Given a viewer is watching video "v1" with a token that expires in 30 seconds
    When the player asks the host page for a new token
    And the host page answers with a fresh token
    Then playback continues without interruption
