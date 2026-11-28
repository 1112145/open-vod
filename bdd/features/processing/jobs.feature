@v0.1 @processing
Feature: Reliable processing jobs
  Jobs run from a queue stored in Postgres, so a single database is enough to self-host.

  Scenario: A failing job is retried before the video fails
    Given a transcode job that fails every time
    When the job runs
    Then it is attempted 3 times with an increasing delay
    And the video status is "failed" after the third attempt

  Scenario: A crashed job leaves no partial output
    Given a package job that crashes half way
    When the job is run again
    Then the media bucket only holds the output of the successful run

  Scenario: Several workers share the queue
    Given 3 workers are running
    When 9 videos are uploaded
    Then each video is processed exactly once
