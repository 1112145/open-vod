@v0.1 @ops
Feature: Self-hosting with Docker Compose
  Background:
    Given a machine with Docker and Docker Compose

  Scenario: Quickstart in under 5 minutes
    When the operator copies the example environment file
    And starts Docker Compose with the "local-s3" profile
    Then the API, worker, player and dashboard report healthy within 5 minutes
    And a sample video can be uploaded and played

  Scenario: Health and readiness
    Given the API is running
    When Postgres becomes unreachable
    Then "/healthz" still answers 200
    And "/readyz" answers 503

  Scenario: Metrics for monitoring
    When "/metrics" is scraped
    Then it exposes queued jobs, job durations, failed jobs, key requests and rejected tokens

  Scenario: Upgrades migrate the database first
    Given a running deployment of the previous release
    When the operator runs the migrate command of the new release
    And replaces the API and worker containers one by one
    Then playback keeps working during the upgrade
