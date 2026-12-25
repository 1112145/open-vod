@v0.2 @library
Feature: Several libraries
  One instance serves several teams, sites or customers. Each library has its own
  videos, collections, API keys, embed secret and settings, and knows nothing of the others.

  Scenario: An owner adds a library
    Given a new instance
    And I am signed in as an "owner"
    When I add the library "Đào tạo nội bộ"
    Then its short name in embed codes is "dao-tao-noi-bo"
    And it has no videos, allows no site and has an embed secret of its own

  Scenario: A short name is used once and never changes
    Given a library "Training"
    When I add another library with the short name of "Training"
    Then the request fails with error "slug_taken"
    When I rename library "Training" to "Courses"
    Then its short name is the same as before

  Scenario: People work in the library they name
    Given I am signed in as an "editor"
    And a video "Intro" in library "Training"
    Then I find "Intro" in library "Training"
    And I do not find "Intro" in library "Marketing"

  Scenario: Libraries may use the same names
    Given a collection "Course A" and a video with the external ID "lms-1" in library "Training"
    When I create the same collection and a video with the same external ID in library "Marketing"
    Then each of the two libraries has one of each

  Scenario: A video only plays with a token of its own library
    Given a ready video "Intro" in library "Training"
    When a viewer opens "Intro" with a token signed by library "Marketing"
    Then the viewer gets no playback session

  Scenario: Each library has its own allowed sites
    Given library "Training" allows the origin "https://learn.example.com"
    And library "Marketing" allows the origin "https://www.example.com"
    Then only "https://learn.example.com" can embed videos of library "Training"
    And only "https://www.example.com" can embed videos of library "Marketing"

  Scenario Outline: Each library chooses its renditions
    Given a library that makes the renditions <chosen>
    And a landscape source with a height of <source height>
    When the video is transcoded
    Then the renditions are <made>

    Examples:
      | chosen     | source height | made       |
      | 480p, 720p | 1080          | 480p, 720p |
      | 1080p      | 720           | 720p       |

  @cli
  Scenario: An operator makes a key for one library
    Given a library "Training"
    When an operator creates an API key for library "Training" on the command line
    Then that key works in library "Training"

  Scenario: Only a library without videos can be deleted
    Given I am signed in as an "owner"
    And a video "Intro" in library "Training"
    When I delete library "Training"
    Then the request fails with error "library_not_empty"
    When the video "Intro" is deleted and its files are purged
    And I delete library "Training"
    Then library "Training" is gone and its API keys no longer work

  Scenario: The last library cannot be deleted
    Given a new instance
    And I am signed in as an "owner"
    When I delete library "Default"
    Then the request fails with error "last_library"

  @e2e
  Scenario: Switch libraries in the dashboard
    Given I am signed in as an "owner"
    And a video "Intro" in library "Training"
    And a video "Teaser" in library "Marketing"
    When I open the dashboard and switch to library "Marketing"
    Then I see "Teaser" but not "Intro"
    And the address of the page leads to the same library again

  @e2e
  Scenario: Look after a library in the dashboard
    Given a new instance
    And I am signed in as an "owner"
    When I add the library "Customer videos" in the dashboard
    And I choose the renditions 480p and 720p in its settings
    Then new videos of library "Customer videos" are made in 480p, 720p
    When I delete the library in the dashboard
    Then the dashboard shows library "Default" again
