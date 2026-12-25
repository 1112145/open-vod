@v0.3 @processing
Feature: Watch a video before all its qualities are ready
  Encoding a long video takes a while. Its lowest rendition is made first, so
  viewers can start with that one, and better ones join as they finish.

  Scenario: The lowest rendition comes first
    Given videos of 1 second or longer are playable early
    When a 720p video of 2 minutes is uploaded
    Then the video becomes "ready" while its version is still "processing"
    And a viewer can play it at 360p only
    And "video.ready" is announced once
    And when processing ends, new viewers get 360p, 480p and 720p

  Scenario: Renditions join the master playlist one by one, lowest first
    Given a video with clean 360p, 480p and 720p renditions
    When it is packaged while a viewer reloads the master playlist
    Then the playlist starts with 360p and only ever gains renditions
    And it ends with 360p, 480p and 720p

  Scenario: A video keeps playing when a higher rendition fails
    Given a video with clean 360p, 480p and 720p renditions
    And its 720p rendition cannot be read
    When the video is packaged and gives up
    Then its version is "failed" and the video is "ready"
    And a viewer can play it at 360p and 480p only
    When the 720p rendition is repaired and processing is retried
    Then new viewers get 360p, 480p and 720p
    And the renditions that were already playable were not made again

  Scenario: A new version replaces a playing one only when it is complete
    Given videos of 1 second or longer are playable early
    And a playing video with 360p, 480p and 720p
    When a new 720p file of 1 minute replaces it
    Then viewers get version 1 until every rendition of version 2 is ready

  Scenario: Early playback can be turned off
    Given early playback is turned off
    When a 720p video of 1 minute is uploaded
    Then all its renditions are encoded together
