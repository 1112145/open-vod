@v0.3 @processing
Feature: Encode on an NVIDIA graphics card
  TRANSCODER=ffmpeg-nvenc encodes on the graphics card instead of the
  processor. Everything else about the renditions stays the same.

  Scenario: A worker that cannot use a graphics card says so
    When a worker starts with "TRANSCODER=ffmpeg-nvenc" on a machine without a graphics card
    Then it stops with "needs an NVIDIA GPU that this worker can use"

  # Runs with BDD_GPU=1 on a machine that has a graphics card.
  @gpu
  Scenario: The ladder and the keyframes are those of the processor
    Given a worker that encodes on an NVIDIA graphics card
    When a video is transcoded
    Then the renditions are 360p, 480p, 720p, 1080p
    And every rendition has a keyframe every 2 seconds
    And the keyframes fall at the same timestamps in every rendition
    And every rendition can be decoded from start to end
