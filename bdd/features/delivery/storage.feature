@v0.1 @delivery
Feature: S3-compatible storage chosen by environment
  One driver talks to any S3-compatible service, so providers are interchangeable.

  Scenario Outline: The storage contract passes on every supported provider
    Given STORAGE_DRIVER is "s3"
    And S3_ENDPOINT points to <provider>
    When the storage contract tests run
    Then multipart upload, presigned part URLs, listing parts, put, get, presigned get and prefix deletion all pass

    Examples:
      | provider      |
      | Cloudflare R2 |
      | AWS S3        |
      | Garage        |
      | SeaweedFS     |

  Scenario: Path-style addressing for self-hosted storage
    Given S3_FORCE_PATH_STYLE is "true"
    When the API presigns a part URL
    Then the bucket name is in the URL path, not in the host name

  Scenario: The private bucket is never public
    When anyone requests a source file from the private bucket without a signature
    Then the request is denied

  Scenario: A missing setting stops the service at start-up
    Given S3_BUCKET_MEDIA is not set
    When the API starts
    Then it exits with a message naming "S3_BUCKET_MEDIA"
