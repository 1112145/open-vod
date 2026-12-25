@v1.0 @dashboard @e2e
Feature: Collections as folders
  As an editor
  I want to handle videos the way I handle files on my computer
  So that I can sort them and find them without learning anything new

  Background:
    Given I am signed in as an "editor"
    And a library "Training"

  Scenario: Open a collection
    Given a video "Welcome" in library "Training"
    And a video "Intro" in collection "Course A"
    When I open the library in the dashboard
    Then I see the collection "Course A"
    And I see "Welcome" but not "Intro"
    When I open the collection "Course A"
    Then I see "Intro" but not "Welcome"

  Scenario: Drag a video into a collection
    Given a video "Welcome" in library "Training"
    And I create a collection "Course A"
    When I drag "Welcome" onto the collection "Course A"
    Then "Welcome" is listed in "Course A"

  Scenario: Drop a file from the computer on a collection
    Given I create a collection "Course A"
    When I drop the video file "Lesson one.mp4" on the collection "Course A"
    Then "Lesson one" is listed in "Course A"

  Scenario: Move several videos at once
    Given videos "Intro", "Summary" and "Teaser" created in that order
    And I create a collection "Course A"
    When I select "Intro" and "Summary" and move them to "Course A"
    Then "Intro" is listed in "Course A"
    And "Summary" is listed in "Course A"
    And "Teaser" is not listed in "Course A"

  Scenario: Search in every collection
    Given a video "Intro" in collection "Course A"
    When I search for "intro" in the dashboard
    Then I see that "Intro" is in "Course A"

  Scenario: Delete a collection but keep its videos
    Given a collection "Course A" with 2 videos
    When I delete the collection "Course A" in the dashboard
    Then there is no collection "Course A"
    And I see "Video 1" and "Video 2"
