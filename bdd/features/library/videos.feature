@library
Feature: Manage videos
  As a library admin
  I want to find, rename, replace and delete videos
  So that the library stays organised without breaking embeds

  Background:
    Given a library "Training"
    And I am authenticated with an API key of library "Training"

  @v0.1
  Scenario: List videos newest first
    Given videos "A", "B" and "C" created in that order
    When I list the videos
    Then the videos are returned in the order "C", "B", "A"

  @v0.1
  Scenario: Filter by status
    Given a "ready" video "Intro" and a "failed" video "Broken"
    When I list videos with status "failed"
    Then only "Broken" is returned

  @v0.1
  Scenario: Search ignores Vietnamese diacritics and case
    Given a video titled "Hướng dẫn đăng nhập"
    When I search for "huong dan DANG NHAP"
    Then the results include "Hướng dẫn đăng nhập"

  @v0.1
  Scenario: Rename a video without changing its embed code
    Given a ready video titled "Intro"
    When I rename it to "Introduction"
    Then its title is "Introduction"
    And its embed code is unchanged

  @v0.1
  Scenario: Replacing the source creates a new version
    Given a ready video at version 1
    When I upload a new source file for it
    Then version 2 is processed
    And viewers keep getting version 1 until version 2 is "ready"
    And viewers get version 2 once it is "ready"
    And the embed code is unchanged

  @v0.1
  Scenario: Deleting a video hides it at once
    Given a ready video "Intro"
    When I delete "Intro"
    Then "Intro" is not returned by the API
    And new playback sessions for "Intro" are refused
    And its files are still in storage

  @v0.1
  Scenario: Deleted videos are removed from storage after 7 days
    Given a video deleted 7 days ago
    When the purge job runs
    Then its source, clean renditions and encrypted segments are removed from storage

  @v1.0
  Scenario: See how much a library holds
    Given a video whose source file was replaced and that was repackaged
    And a video that has no file yet
    And a deleted video with a source file
    When I ask how much the library holds
    Then it holds 2 videos
    And their size is that of both source files of the first one

  @v1.0 @e2e
  Scenario: See how much a library holds in the dashboard
    Given I am signed in as an "editor"
    And a video "Intro" with a source file of 1500000000 bytes
    When I open the video list
    And I search the list for "nothing like it"
    Then the page still says "1 video · 1.5 GB of source files"
