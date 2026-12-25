@v0.4 @analytics
Feature: Analytics
  For each video and day: how often it was watched, for how long, and how much data that took.
  A view is a session that has fetched a key, which the player does when playback starts.

  Background:
    Given a library with a ready video "Safety basics"

  @e2e
  Scenario: Watching a video counts
    When a viewer watches "Safety basics" for 6 seconds and pauses
    Then "Safety basics" has 1 view today
    And its watch time is about 6 seconds
    And its data is what the player loaded
    When the viewer goes on for 4 seconds and closes the page
    Then "Safety basics" still has 1 view today
    And its watch time is about 10 seconds

  @e2e
  Scenario: Opening a page is not a view
    When a viewer opens the page with "Safety basics" and does not play it
    Then "Safety basics" has 0 views today

  @e2e
  Scenario: The preview in the dashboard does not count
    When an editor plays the preview of "Safety basics" for 3 seconds
    Then "Safety basics" has 0 views today

  Scenario: Native apps
    Given a session of an app for "Safety basics"
    When the app loads the first key twice
    Then "Safety basics" has 1 view today
    When the app reports 0 seconds of watch time without the amount of data
    Then its watch time is about 0 seconds

  Scenario: Data is estimated when the player cannot measure it
    Given a session of an app for "Safety basics" that started 60 seconds ago
    When the app reports 40 seconds of watch time in 360p without the amount of data
    Then its data is that of 40 seconds in 360p

  Scenario Outline: Reports are only believed as far as they are possible
    Given a session of an app for "Safety basics" that started 60 seconds ago
    When the app reports <watched> seconds of watch time and <data> MB of data
    Then its watch time is at most 65 seconds
    And its data is at most 1000 MB

    Examples:
      | watched | data    |
      | 86400   | 1       |
      | 30      | 9000000 |

  Scenario: An older report that arrives late changes nothing
    Given a session of an app for "Safety basics" that started 60 seconds ago
    When the app reports 40 seconds of watch time and 5 MB of data
    And the app reports 20 seconds of watch time and 2 MB of data
    Then its watch time is about 40 seconds
    And its data is 5 MB

  Scenario: Totals of a library
    Given these numbers were counted:
      | video         | days ago | views | watched seconds | data MB |
      | Safety basics | 0        | 5     | 300             | 50      |
      | Safety basics | 2        | 1     | 60              | 10      |
      | Welcome       | 2        | 9     | 90              | 15      |
      | Welcome       | 40       | 70    | 7000            | 700     |
    When a full API key asks for the analytics of the last 7 days
    Then the library has 15 views, 450 seconds and 75 MB
    And there is a number for each of the 7 days
    And the most viewed videos are "Welcome" and "Safety basics"
    And sorted by watch time they are "Safety basics" and "Welcome"
    And "Welcome" has 79 views in the last 60 days

  Scenario Outline: Periods that make no sense are refused
    When a full API key asks for the analytics from "<from>" to "<to>"
    Then the request is refused with "invalid_request"

    Examples:
      | from       | to         |
      | 2026-02-10 | 2026-02-01 |
      | 2020-01-01 | 2026-01-01 |
      | yesterday  | 2026-01-01 |

  Scenario: Numbers stay after the sessions are deleted
    Given "Safety basics" was played in a session that ended 100 days ago
    When the maintenance job has deleted that session
    Then "Safety basics" still has 1 view

  Scenario: Another library's numbers stay private
    Given another library with an API key
    When that key asks for the analytics of "Safety basics"
    Then the request is refused with "video_not_found"

  @e2e
  Scenario: Analytics in the dashboard
    Given these numbers were counted:
      | video         | days ago | views | watched seconds | data MB |
      | Safety basics | 0        | 5     | 3600            | 50      |
      | Welcome       | 2        | 1200  | 7200            | 2500    |
      | Welcome       | 60       | 10    | 60              | 10      |
    And an editor is signed in to the dashboard
    When they open "Analytics"
    Then they see 1,205 views, 3 h of watch time and 2.55 GB of data
    And "Welcome" comes first in the list of videos
    When they choose the last 90 days
    Then they see 1,215 views
    When they open "Safety basics" from the list
    Then its page shows 5 views
