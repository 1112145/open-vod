@v1.0 @dashboard @e2e
Feature: The dashboard in the language of the person
  Background:
    Given I am signed in as an "owner"

  Scenario: Follow the browser
    Given my browser prefers Vietnamese
    When I open the video list
    Then the dashboard is in Vietnamese

  Scenario: Choose another language
    When I open the video list
    Then the dashboard is in English
    When I choose "Tiếng Việt" as the language of the dashboard
    Then the dashboard is in Vietnamese
    And it still is after I reload the page

  Scenario: Errors are explained in the language of the dashboard
    Given my browser prefers Vietnamese
    When I sign in with a wrong password in the browser
    Then I read "Email hoặc mật khẩu không đúng"

  Scenario: Translate the title of a video
    Given a ready video "Introduction"
    When I open "Introduction" and add the title "Giới thiệu" for "vi"
    Then the video has the title "Giới thiệu" for "vi"
