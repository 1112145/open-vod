@v0.1 @security @playback
Feature: Session-scoped playlists
  Playlists are generated per session by the API. Segments come from the CDN;
  keys come from the key server.

  Background:
    Given the public API URL is "https://api.example.com"
    And the CDN base URL is "https://media.example.com"
    And an active playback session for a ready video with renditions 360p and 720p

  Scenario: The master playlist lists every rendition
    When the player requests the master playlist
    Then it lists the 360p and 720p variants
    And each variant URL is bound to the session

  Scenario: Media playlists point segments at the CDN and keys at the key server
    When the player requests the 720p playlist
    Then every segment URL starts with "https://media.example.com/"
    And every key URI starts with "https://api.example.com/keys/" and carries the session token

  Scenario: Playlists are never cached
    When the player requests any playlist
    Then the response has "Cache-Control: no-store"

  Scenario: Playlists of an expired session are refused
    Given the session has expired
    When the player requests the master playlist
    Then the response status is 401
