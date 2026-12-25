@v0.2 @upload
Feature: Uploads with the TUS protocol
  Tools that already speak TUS can upload to open-vod without new code. The bytes pass through
  the API then, so it is off unless the operator turns it on.

  Scenario: Upload a file in pieces of any size
    Given a video file and a TUS client with an API key
    When the client uploads the file in pieces of 100 KB as "Lesson one"
    Then the video "Lesson one" becomes ready
    And its source has the same bytes as the file

  Scenario: Continue an interrupted upload
    Given a video file and a TUS client with an API key
    And an upload that broke off in the middle
    When another client continues it
    Then it starts at the byte where the first one stopped
    And its source has the same bytes as the file

  Scenario: Upload a new source for an existing video
    Given a video file and a TUS client with an API key
    And a video without a file
    When the client uploads the file for that video
    Then that video becomes ready and no other video exists

  Scenario Outline: Refuse requests that would damage an upload
    Given an open TUS upload that has received 1000 bytes
    When a client sends <request>
    Then the answer is <status> and the upload still has 1000 bytes

    Examples:
      | request                         | status |
      | bytes for another position      | 409    |
      | more bytes than the file has    | 413    |
      | bytes with another content type | 415    |
      | bytes with another API key      | 404    |

  Scenario: Only one client writes at a time
    Given an open TUS upload that has received 1000 bytes
    And a client that is sending more
    When another client sends bytes for the same position
    Then the answer is 423

  Scenario: Cancel an upload
    Given an open TUS upload that has received 1000 bytes
    When the client ends it
    Then nothing of it is left in storage
    And asking for its position answers 410

  Scenario: Off by default
    Given an instance without TUS_ENABLED
    When a client asks what the TUS endpoint can do
    Then the answer is 404
