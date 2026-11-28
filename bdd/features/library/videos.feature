@v0.1 @library
Feature: Manage videos
  As a library admin
  I want to find, rename, replace and delete videos
  So that the library stays organised without breaking embeds

  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  Scenario: List videos newest first
    Given videos "A", "B" and "C" created in that order
    When I list the videos
    Then the videos are returned in the order "C", "B", "A"

  Scenario: Filter by status
    Given a "ready" video "Intro" and a "failed" video "Broken"
    When I list videos with status "failed"
    Then only "Broken" is returned

  Scenario: Search ignores Vietnamese diacritics and case
    Given a video titled "Hướng dẫn đăng nhập"
    When I search for "huong dan DANG NHAP"
    Then the results include "Hướng dẫn đăng nhập"

  Scenario: Rename a video without changing its embed code
    Given a ready video titled "Intro"
    When I rename it to "Introduction"
    Then its title is "Introduction"
    And its embed code is unchanged

  Scenario: Replacing the source creates a new version
    Given a ready video at version 1
    When I upload a new source file for it
    Then version 2 is processed
    And viewers keep getting version 1 until version 2 is "ready"
    And viewers get version 2 once it is "ready"
    And the embed code is unchanged

  Scenario: Deleting a video hides it at once
    Given a ready video "Intro"
    When I delete "Intro"
    Then "Intro" is not returned by the API
    And new playback sessions for "Intro" are refused
    And its files are still in storage

  Scenario: Deleted videos are removed from storage after 7 days
    Given a video deleted 7 days ago
    When the purge job runs
    Then its source, clean renditions and encrypted segments are removed from storage
