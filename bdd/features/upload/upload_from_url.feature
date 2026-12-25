@v0.2 @upload
Feature: Videos from an address
  A file that is already on the web, such as in the storage of another platform, does not have
  to pass through someone's computer. The worker fetches it.

  Scenario: Make a video from an address
    Given a site that offers a video file behind a redirect
    When I create a video and give the address of that file
    Then the video becomes ready
    And its source is in the private bucket
    And the address is no longer stored

  Scenario: An interrupted download goes on where it stopped
    Given a site that closes the connection after half of the file
    When I create a video and give the address of that file
    Then the video becomes ready
    And the site sent no byte twice

  Scenario Outline: Explain why a file cannot be fetched
    Given a site that <answers>
    When I create a video and give the address of that file
    Then the video fails with error "<code>"

    Examples:
      | answers                           | code           |
      | no longer has the file            | fetch_refused  |
      | shows a web page instead          | not_a_file     |
      | is in a private network           | private_address |

  Scenario: Try again after the site was repaired
    Given a site that no longer has the file
    And I create a video and give the address of that file
    And the video fails with error "fetch_refused"
    When the site has the file again and I try processing again
    Then the video becomes ready

  Scenario: Refuse something that is no web address
    When I create a video and give the address "file:///etc/passwd"
    Then the request fails with error "invalid_url"

  @dashboard @e2e
  Scenario: Add a video by its address in the dashboard
    Given I am signed in as an "editor"
    And a site that offers a video file behind a redirect
    When I add its address in the dashboard
    Then the video appears in the list and becomes ready
