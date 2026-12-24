@processing
Feature: Poster and seek preview images

  @v0.1
  Scenario: A poster is taken at 10% of the duration
    Given a ready video of 10 minutes
    Then its poster is the frame at 1 minute
    And the poster is available as WebP and JPEG through the CDN

  @v0.2 @planned
  Scenario: Seek preview sprites
    Given a ready video of 25 minutes
    When the sprite job runs
    Then 150 frames are captured, one every 10 seconds
    And they are packed into 2 sheets of at most 100 tiles of 160x90
    And a WebVTT file maps each 10-second range to a tile with "#xywh="
