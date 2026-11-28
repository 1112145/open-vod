@v0.1 @processing
Feature: Probe the source file
  The worker inspects every source before spending time on encoding.

  Scenario: Media details are recorded
    Given an uploaded 1920x1080 30 fps H.264 source of 12 minutes with AAC audio
    When the probe job runs
    Then the video records a duration of 12 minutes
    And the video records a width of 1920 and a height of 1080
    And a "transcode" job is queued

  Scenario Outline: Unusable sources are rejected before encoding
    Given an uploaded <source>
    When the probe job runs
    Then the video status is "failed"
    And the error code is "<error>"
    And no "transcode" job is queued

    Examples:
      | source                               | error           |
      | audio-only MP3 file                  | no_video_stream |
      | text file renamed to .mp4            | invalid_media   |
      | video longer than the duration limit | too_long        |

  Scenario: Rotation metadata is honoured
    Given an uploaded phone video stored as 1920x1080 with a 90 degree rotation flag
    When the video is processed
    Then every rendition plays upright in portrait orientation
