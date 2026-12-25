@v0.2 @api
Feature: A description of the API for programs
  Tools and SDKs are generated from the OpenAPI document. Every scenario compares the answers it
  gets with that document.

  Scenario: An instance describes its own API
    When I ask the instance for its OpenAPI document
    Then it is the one in the documentation
    And every video in a list looks as it says
