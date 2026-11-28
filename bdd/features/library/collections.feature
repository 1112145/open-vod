@v0.1 @library
Feature: Collections
  As a library admin
  I want to group videos in nested collections
  So that videos are organised the way courses are

  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  Scenario: Create nested collections
    When I create a collection "Course A"
    And I create a collection "Module 1" inside "Course A"
    Then "Module 1" is a child of "Course A"

  Scenario: Move a video between collections
    Given a video "Intro" in collection "Module 1"
    When I move "Intro" to collection "Module 2"
    Then "Intro" is listed in "Module 2"
    And "Intro" is not listed in "Module 1"

  Scenario: A collection that still holds videos cannot be deleted
    Given a collection "Module 1" with 2 videos
    When I delete the collection "Module 1"
    Then the request fails with error "collection_not_empty"
