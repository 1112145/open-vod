@v0.2 @planned @api
Feature: Webhooks
  Background:
    Given library "Training" has a webhook URL and a webhook secret

  Scenario Outline: Status changes are delivered
    When a video of library "Training" <change>
    Then a "<event>" webhook is delivered

    Examples:
      | change             | event            |
      | is created         | video.created    |
      | finishes uploading | video.uploaded   |
      | starts processing  | video.processing |
      | becomes ready      | video.ready      |
      | fails              | video.failed     |
      | is deleted         | video.deleted    |

  Scenario: Deliveries are signed with Standard Webhooks headers
    When a "video.ready" webhook is delivered
    Then the request has "webhook-id", "webhook-timestamp" and "webhook-signature" headers
    And the signature verifies with the webhook secret

  Scenario: Failed deliveries are retried for 24 hours
    Given the webhook URL answers with status 500
    When a "video.ready" webhook is delivered
    Then the delivery is retried with an increasing delay
    And retries stop 24 hours after the first attempt

  Scenario: Retries keep the same webhook ID
    Given the first delivery of a webhook failed
    When the delivery is retried
    Then the "webhook-id" header is the same as in the first attempt
