@delivery
Feature: CDN chosen by environment
  Playlists are generated per session, so changing the CDN never requires repackaging.

  @v0.1
  Scenario Outline: Segment URLs use the configured CDN
    Given CDN_DRIVER is "<driver>"
    And CDN_BASE_URL is "<base url>"
    When a media playlist is generated for a playback session
    Then every segment URL starts with "<base url>"

    Examples:
      | driver     | base url                  |
      | cloudflare | https://media.example.com |
      | generic    | https://cdn.example.net   |

  @v0.1
  Scenario: Switching CDN only takes a restart
    Given videos were packaged while CDN_DRIVER was "cloudflare"
    When the operator sets CDN_DRIVER to "generic" and restarts the API
    Then new playback sessions use the generic CDN URLs
    And the videos play without being repackaged

  @v0.1
  Scenario: The Cloudflare driver only accepts R2 as origin
    Given CDN_DRIVER is "cloudflare"
    And S3_ENDPOINT points to a provider other than Cloudflare R2
    When the API starts
    Then it exits with a message saying Cloudflare's CDN terms only allow video stored on Cloudflare

  @v0.2
  Scenario Outline: Signed segment URLs
    Given CDN_DRIVER is "<driver>"
    And CDN_SIGNING is "<signing>"
    When a media playlist is generated for a playback session
    Then every segment URL carries a signature that expires with the session

    Examples:
      | driver     | signing    |
      | cloudflare | hmac       |
      | generic    | hmac       |
      | cloudfront | cloudfront |
      | bunny      | bunny      |

  @v0.2
  Scenario: Playback goes on when the signature is replaced
    Given a CDN that refuses segments without a valid signature
    And a viewer is watching video "v1" with a token that expires in 30 seconds
    When the player asks the host page for a new token
    And the host page answers with a fresh token
    Then playback continues without interruption
    And a part that was not loaded before plays with the new signature

  @v0.2
  Scenario Outline: Deleted videos are purged from the CDN
    Given an instance that may purge the CDN "<driver>"
    And a video deleted 7 days ago
    When the purge job runs
    Then the CDN purge API is called for the video's media prefix

    Examples:
      | driver     |
      | cloudfront |
      | bunny      |

  @v0.2
  Scenario: A CDN that does not answer is asked again
    Given an instance that may purge the CDN "bunny"
    And the purge API of the CDN is down
    And a video deleted 7 days ago
    When the purge job runs
    And the purge API of the CDN is back
    And the purge job runs
    Then the CDN purge API is called for the video's media prefix
