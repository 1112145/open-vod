@v0.2 @library
Feature: A player in the colours of the library
  Owners give the player the colour and the logo of their organisation.

  Scenario: Set a colour and a logo
    Given a ready video "Intro"
    When an owner sets the player colour "#D92D20" and uploads a logo
    Then the settings show the colour "#d92d20" and the address of the logo
    And the logo can be loaded without signing in

  @e2e
  Scenario: Viewers see the theme of their library
    Given a ready video "Intro" in library "Training"
    And a ready video "Tour" in library "Marketing"
    And library "Training" has the player colour "#d92d20" and a logo
    When a viewer opens "Intro"
    Then the player uses the colour "#d92d20" and shows the logo
    When a viewer opens "Tour"
    Then the player uses its own colour and shows no logo

  Scenario Outline: Refuse what is not an image
    When an owner uploads <file> as the logo
    Then the request fails with error "invalid_image"

    Examples:
      | file                       |
      | an SVG file                |
      | text with the name of a PNG |

  @dashboard @e2e
  Scenario: Change the theme in the dashboard
    Given I am signed in as an "owner"
    When I choose the colour "#d92d20" and a logo in the settings
    Then the settings show the colour "#d92d20" and the address of the logo
    When I remove both in the settings
    Then the library has no colour and no logo
