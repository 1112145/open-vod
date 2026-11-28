@v0.1 @ops @security
Feature: Backup and restore
  Losing the database or the master key means losing the ability to decrypt the library.

  Scenario: A restored deployment plays existing videos
    Given a database backup and the master key of a deployment
    When the operator restores them on a new deployment that uses the same buckets
    Then existing videos play

  Scenario: A wrong master key is detected at start-up
    Given a restored database
    And a KEY_ENCRYPTION_KEY that does not match it
    When the API starts
    Then it exits with a message saying the content keys cannot be unwrapped

  Scenario: The media bucket can be rebuilt
    Given the media bucket was lost
    When the operator repackages every video
    Then every video plays again
    And no video is transcoded again
