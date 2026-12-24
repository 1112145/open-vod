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

  @v0.2 @planned
  Scenario Outline: Signed segment URLs
    Given CDN_DRIVER is "<driver>"
    And CDN_SIGNING is "<signing>"
    When a media playlist is generated for a playback session
    Then every segment URL carries a signature that expires with the session

    Examples:
      | driver     | signing    |
      | cloudflare | hmac       |
      | cloudfront | cloudfront |
      | bunny      | bunny      |

  @v0.2 @planned
  Scenario: Deleted videos are purged from the CDN
    Given a video deleted 7 days ago
    When the purge job runs
    Then the CDN purge API is called for the video's media prefix
