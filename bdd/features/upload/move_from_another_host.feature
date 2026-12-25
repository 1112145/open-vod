@v1.0 @upload @cli
Feature: Move videos from another host
  As an operator who leaves another video host
  I want open-vod to fetch my videos from there
  So that nobody has to download and upload them, and my site can find them by their old IDs

  Background:
    Given a library "Training"

  Scenario: Move a library from Bunny Stream
    Given a Bunny Stream library with these videos:
      | id     | title       | collection | has                         |
      | aaa-01 | Lesson one  | Basics     | original, captions, chapter |
      | aaa-02 | Lesson two  | Basics     | MP4 files                   |
      | aaa-03 | Lesson three |           | only HLS                    |
    When I make a list of its videos with the example script
    Then the script says that "aaa-03" has no file to fetch
    When I import the list
    Then "Lesson one" and "Lesson two" become ready in the collection "Basics"
    And "Lesson one" has its captions and chapters
    And my site finds each video by its old ID
    And the mapping file names the old and the new ID of each video

  Scenario: Import a list again after a file could not be fetched
    Given a list with two videos, and the file of the second is missing
    And I import the list
    And the second video has failed
    When the file is there and I import the list again
    Then the first video is reported as already imported
    And the second video becomes ready
    And there are still two videos

  Scenario: Refuse a list with mistakes before anything is created
    Given a list in which two videos have the same ID
    When I import the list
    Then the import names the ID that is there twice
    And no videos were created
