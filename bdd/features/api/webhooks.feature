@v0.2 @api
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

  Scenario: Each status change is delivered once
    When a video of library "Training" becomes ready
    Then exactly these webhooks are delivered:
      | video.created    |
      | video.uploaded   |
      | video.processing |
      | video.ready      |

  Scenario: Deliveries are signed with Standard Webhooks headers
    When a "video.ready" webhook is sent
    Then the request has "webhook-id", "webhook-timestamp" and "webhook-signature" headers
    And the signature verifies with the webhook secret

  Scenario: Failed deliveries are retried for 24 hours
    Given the webhook URL answers with status 500
    When a "video.ready" webhook is sent
    Then the delivery is retried with an increasing delay
    And retries stop 24 hours after the first attempt

  Scenario: Retries keep the same webhook ID
    Given the first delivery of a webhook failed
    When the delivery is retried
    Then the "webhook-id" header is the same as in the first attempt

  Scenario: Webhooks cannot reach private addresses
    Given the webhook URL of library "Training" is "http://127.0.0.1:3001/healthz"
    When a "video.ready" webhook is sent
    Then the delivery fails because the address is private

  Scenario: An owner sets up a webhook in the dashboard
    When an owner enters a webhook URL in the settings of library "Training"
    Then the dashboard shows the webhook secret
    And the dashboard lists the deliveries
    And an editor of the library cannot see the webhook
