@v0.1 @upload
Feature: Direct multipart upload to object storage
  As a library admin
  I want the browser to upload large files straight to object storage
  So that video bytes never pass through the API and an interrupted upload can resume

  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  Scenario: Open an upload session for a new video
    When I create a video titled "Onboarding 101"
    And I open an upload for that video with a 1.2 GiB file "onboarding.mp4" of type "video/mp4"
    Then the video status is "uploading"
    And the upload has an upload ID and a part size of 16 MiB
    And the source object key is inside the private bucket

  Scenario Outline: Part size is fixed for the whole upload and keeps it under 10,000 parts
    Given the maximum upload size is 500 GiB
    When I open an upload for a file of <file size>
    Then the part size is <part size>
    And the upload needs at most 10000 parts

    Examples:
      | file size | part size |
      | 100 MiB   | 16 MiB    |
      | 20 GiB    | 16 MiB    |
      | 200 GiB   | 21 MiB    |

  Scenario: Presigned URLs are issued in batches
    Given an open upload of 75 parts
    When I request presigned URLs for parts 1 to 10
    Then I receive one URL for each of parts 1 to 10
    And each URL expires after 1 hour

  Scenario: Parts go straight to storage
    Given presigned URLs for parts 1 to 3
    When the browser uploads each part to its URL
    Then storage returns an ETag for each part
    And the API receives none of the uploaded bytes

  @e2e
  Scenario: The browser can read part ETags
    Given the private bucket allows PUT requests from the dashboard origin
    When the dashboard uploads a part
    Then the browser can read the "ETag" response header

  Scenario: Complete an upload
    Given all 75 parts of an upload are in storage
    When I complete the upload with every part number and its ETag
    Then the source file exists in the private bucket
    And the video status becomes "uploaded"
    And a "probe" job is queued for the video

  Scenario: Resume an interrupted upload
    Given an open upload of 75 parts where parts 1 to 40 are in storage
    When I ask for the state of the upload
    Then the response lists parts 1 to 40 with their ETags
    And only parts 41 to 75 remain to be uploaded

  Scenario: Completing with a missing part is refused
    Given an open upload of 75 parts where part 12 was never uploaded
    When I complete the upload
    Then the request fails with error "upload_incomplete"
    And the video status is still "uploading"

  Scenario: Abort an upload
    Given an open upload
    When I abort the upload
    Then the multipart upload no longer exists in storage
    And the video status is "created"

  Scenario: Files over the size limit are refused
    Given the maximum upload size is 20 GiB
    When I open an upload for a file of 25 GiB
    Then the request fails with error "file_too_large"

  Scenario: Abandoned uploads are cleaned up
    Given an open upload with no activity for 7 days
    When the cleanup job runs
    Then the multipart upload no longer exists in storage
    And the video status is "failed" with error "upload_expired"
