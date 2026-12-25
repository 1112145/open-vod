@v0.3 @ops @kubernetes
Feature: Kubernetes
  Larger installations run open-vod with the Helm chart. Workers follow the number of waiting jobs.

  Background:
    Given a Kubernetes cluster with KEDA

  Scenario: Install the chart
    When the operator installs the chart
    Then the API, worker, player and dashboard of the cluster become ready
    And a video uploaded to the cluster can be played
    And the metrics cannot be read from outside the cluster

  Scenario: Workers follow the queue
    Given open-vod in the cluster with 1 worker and up to 2 more while jobs wait
    When 4 videos are uploaded to the cluster at the same time
    Then more workers start
    And every video becomes ready without a job being interrupted
    And only 1 worker is left when there is nothing more to do

  Scenario: Workers with a graphics card
    When the operator turns on workers with a graphics card
    Then they ask for 1 graphics card and encode on it
    And the other workers stay as they are
