@v0.1 @upload @cli
Feature: Bulk import from a local folder
  As an operator moving an existing library
  I want to import a whole folder with one command
  So that hundreds of files do not have to be uploaded by hand

  Background:
    Given a library "Training"
    And the CLI is authenticated with an API key of library "Training"

  Scenario: Import every video file in a folder
    Given a folder "courses" with 3 MP4 files and 1 PDF file
    When I import the folder "courses" into library "Training"
    Then 3 videos are created in library "Training"
    And each video is titled after its file name without the extension
    And the PDF file is reported as skipped

  Scenario: Sub-folders become collections
    Given a folder "courses" with sub-folders "Module 1" and "Module 2"
    When I import the folder "courses" with collections taken from sub-folders
    Then the collections "Module 1" and "Module 2" exist
    And each video is in the collection named after its sub-folder

  Scenario: Running the same import twice creates no duplicates
    Given the folder "courses" was already imported
    When I import the folder "courses" again
    Then no new videos are created
    And every file is reported as already imported

  Scenario: Write a mapping of files to video IDs
    When I import the folder "courses" and ask for a mapping file
    Then the mapping file lists each source path with its new video ID

  Scenario: An interrupted import resumes where it stopped
    Given an import of "courses" stopped after 2 of 3 files
    When I import the folder "courses" again
    Then only the remaining file is uploaded
