@library
Feature: Collections
  As a library admin
  I want to group videos in nested collections
  So that videos are organised the way courses are

  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  @v0.1
  Scenario: Create nested collections
    When I create a collection "Course A"
    And I create a collection "Module 1" inside "Course A"
    Then "Module 1" is a child of "Course A"

  @v0.1
  Scenario: Move a video between collections
    Given a video "Intro" in collection "Module 1"
    When I move "Intro" to collection "Module 2"
    Then "Intro" is listed in "Module 2"
    And "Intro" is not listed in "Module 1"

  @v0.1
  Scenario: A collection that still holds videos cannot be deleted
    Given a collection "Module 1" with 2 videos
    When I delete the collection "Module 1"
    Then the request fails with error "collection_not_empty"

  @v1.0
  Scenario: Delete a collection but keep what is in it
    Given I create a collection "Course A"
    And I create a collection "Module 1" inside "Course A"
    And I create a collection "Exercises" inside "Module 1"
    And a video "Intro" in collection "Module 1"
    When I delete the collection "Module 1" and move its contents up
    Then there is no collection "Module 1"
    And "Exercises" is a child of "Course A"
    And "Intro" is listed in "Course A"

  @v1.0
  Scenario: Contents only move up where their names are free
    Given I create a collection "Exercises"
    And I create a collection "Module 1"
    And I create a collection "Exercises" inside "Module 1"
    When I delete the collection "Module 1" and move its contents up
    Then the request fails with error "name_taken"

  @v1.0
  Scenario: A collection may take the place of the one around it
    Given I create a collection "Module 1"
    And I create a collection "Module 1" inside "Module 1"
    When I delete the outer collection "Module 1" and move its contents up
    Then the only collection is "Module 1", at the top level
