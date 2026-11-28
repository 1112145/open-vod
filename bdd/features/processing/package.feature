@v0.1 @processing @security
Feature: Package renditions as AES-128 encrypted HLS
  Segments are MPEG-TS because AES-128 full-segment encryption over TS
  plays everywhere: hls.js, Safari, AVPlayer, ExoPlayer and smart TVs.

  Background:
    Given a video whose clean renditions are ready

  Scenario: Segments are 6-second MPEG-TS files
    When the video is packaged
    Then each rendition is split into MPEG-TS segments of 6 seconds
    And only the last segment may be shorter

  Scenario: Every segment is encrypted with AES-128
    When the video is packaged
    Then every segment in the media bucket is encrypted with AES-128-CBC and PKCS#7 padding
    And every segment decrypts with its content key and the IV declared in its playlist

  Scenario: Playlist templates hold a key placeholder, never a key
    When the video is packaged
    Then each media playlist template declares "METHOD=AES-128" with a key placeholder and an explicit IV
    And no playlist template contains a key URL or key bytes

  Scenario: Content keys never reach storage
    When the video is packaged
    Then no key file is written to any bucket
    And the content key is stored in the database wrapped with the master key

  Scenario Outline: Key rotation
    Given KEY_ROTATION_SEGMENTS is <every>
    When a video of 60 segments is packaged
    Then its playlists use <keys> distinct content keys

    Examples:
      | every | keys |
      | 0     | 1    |
      | 10    | 6    |
      | 25    | 3    |

  Scenario: The master playlist advertises measured bitrates
    When the video is packaged
    Then each variant's BANDWIDTH is the peak bitrate measured from its segments
    And each variant's AVERAGE-BANDWIDTH is the average bitrate measured from its segments
    And each variant declares CODECS and RESOLUTION

  Scenario: Segments are immutable and versioned
    When version 1 of a video is packaged
    Then its segments are stored under a media prefix that ends with "/v1/"
    And every segment is stored with "Cache-Control: public, max-age=31536000, immutable"

  Scenario: Repackaging does not re-encode
    Given a packaged video at version 1
    When an admin repackages the video
    Then version 2 is built from the stored clean renditions
    And no "transcode" job runs
