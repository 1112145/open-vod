@v0.3 @processing
Feature: Encode a long video on several workers
  A long source is cut into chunks at keyframes. Every worker that is free
  encodes some of them, and the results are joined without encoding them again.

  Scenario: Workers share one video
    Given 3 workers that split sources into chunks of 10 seconds
    When a 1-minute source at 29.97 fps is uploaded
    Then more than one worker encoded a part of it
    And the renditions have the same frames, keyframes and sound as those of a single worker
    And every rendition can be decoded from start to end
    And no chunk is left in storage

  Scenario: The chunk of a worker that disappeared is encoded by another one
    Given 1 worker that splits sources into chunks of 10 seconds
    When a worker claims a chunk of a 1-minute source and disappears
    Then the video still becomes ready

  Scenario: Short sources are not split
    Given 1 worker that splits sources into chunks of 60 seconds
    When a 30-second source is uploaded
    Then the video becomes ready without any chunk job
