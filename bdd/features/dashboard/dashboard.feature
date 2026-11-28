@v0.1 @dashboard @e2e
Feature: Admin dashboard
  The dashboard is a client of the public API; it can do nothing the API cannot.
  Signing in and roles are specified in auth/.

  Background:
    Given I am signed in as an "editor"

  Scenario: Upload from the dashboard
    When I drop a video file on the upload area
    Then I see the upload progress
    And the video appears in the list with status "uploading"

  Scenario: Follow processing
    Given a video is being processed
    When I open the video list
    Then I see its processing percentage

  Scenario: Copy the embed code
    Given a ready video "Intro"
    When I copy the embed code of "Intro"
    Then the clipboard holds an iframe for "Intro" that allows "encrypted-media"
