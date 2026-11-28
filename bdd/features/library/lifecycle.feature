@v0.1 @library
Feature: Video status lifecycle
  The status of a video tells clients what they can do with it.

  Scenario Outline: Status transitions
    Given a video with status "<from>"
    When <event>
    Then the video status is "<to>"

    Examples:
      | from       | event                             | to         |
      | created    | an upload is opened               | uploading  |
      | uploading  | the upload is completed           | uploaded   |
      | uploading  | the upload is aborted             | created    |
      | uploaded   | the probe job starts              | processing |
      | processing | the finalize job succeeds         | ready      |
      | processing | a job fails after its last retry  | failed     |
      | failed     | an admin retries processing       | processing |
      | ready      | the video is deleted              | deleted    |

  Scenario: A failed video explains why
    Given a source file with no video stream
    When the video is processed
    Then the video status is "failed"
    And the error code is "no_video_stream"

  Scenario: Processing progress is visible
    Given a video that is being transcoded
    When I get the video
    Then the response includes a progress percentage between 0 and 100
