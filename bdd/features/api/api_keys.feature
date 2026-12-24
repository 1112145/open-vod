@api @security
Feature: API keys
  @v0.1
  Scenario: A new key is shown once
    When an admin creates an API key named "LMS backend" for library "Training"
    Then the key is shown once in the response
    And only a hash of the key is stored

  @v0.1
  Scenario: A playback-only key can do nothing else
    Given an API key of library "Training" with the scope "playback"
    When I create a playback session with that key
    Then the session is created
    When I delete a video with that key
    Then the response status is 403

  @v0.1
  Scenario: A revoked key stops working
    Given an API key that was revoked
    When I list videos with that key
    Then the response status is 401

  @v0.2
  Scenario: Keys are scoped to their library
    Given an API key of library "Training"
    And a video "m1" in library "Marketing"
    When I request video "m1" with that key
    Then the response status is 404
    When I ask for library "Marketing" with that key
    Then the request fails with error "library_not_found"
