@v0.1 @processing
Feature: Transcode into a clean H.264/AAC ladder
  Encoding happens once. The clean renditions are kept so that packaging
  can be redone later (DRM, DASH, other segment lengths) without re-encoding.

  Background:
    Given the library uses the default ladder:
      | rendition | max width | max height | maxrate | bufsize |
      | 360p      | 640       | 360        | 800k    | 1600k   |
      | 480p      | 854       | 480        | 1400k   | 2800k   |
      | 720p      | 1280      | 720        | 2800k   | 5600k   |
      | 1080p     | 1920      | 1080       | 5000k   | 10000k  |
    And audio is AAC-LC stereo at 128 kbps and 48 kHz

  Scenario Outline: Never upscale
    Given a landscape source with a height of <source height>
    When the video is transcoded
    Then the renditions are <renditions>

    Examples:
      | source height | renditions              |
      | 1080          | 360p, 480p, 720p, 1080p |
      | 720           | 360p, 480p, 720p        |
      | 540           | 360p, 480p, 540p        |
      | 360           | 360p                    |
      | 240           | 240p                    |

  Scenario: Portrait videos keep their orientation
    Given a portrait source of 1080x1920
    When the video is transcoded
    Then the 1080p rendition is 1080x1920
    And the 360p rendition is 360x640

  Scenario: Every quality of a long phone screen can be watched
    Given a portrait source of 720x1600
    When the video is transcoded
    Then the 720p rendition is 576x1280
    And the 900p rendition is 720x1600
    And every rendition can be decoded from start to end

  Scenario: Keyframes are aligned across renditions
    When a video is transcoded
    Then every rendition has a keyframe every 2 seconds
    And the keyframes fall at the same timestamps in every rendition

  Scenario: Static content uses far less than the bitrate cap
    Given a 10-minute screen recording of slides at 1080p
    When the video is transcoded
    Then the measured average bitrate of the 1080p rendition is less than half of its 5000 kbps cap

  Scenario: Frame rate is capped at 60 fps
    Given a 1080p source at 120 fps
    When the video is transcoded
    Then every rendition is at 60 fps

  Scenario: Sources without audio still play
    Given a 720p source with no audio stream
    When the video is transcoded
    Then no audio rendition is created
    And the video becomes "ready"

  Scenario: Clean renditions stay private
    When a video is transcoded
    Then its renditions are stored under "renditions/" in the private bucket
    And nothing unencrypted is written to the media bucket
