#!/usr/bin/env node

const [command] = process.argv.slice(2);

const HELP_TEXT = `open-vod CLI

Usage:
  open-vod migrate        Run database schema migrations
  open-vod create-owner   Create the initial owner account
  open-vod import         Bulk import videos from a local folder
`;

switch (command) {
  case "migrate":
  case "create-owner":
  case "import":
    console.log(`Command "${command}" is scaffolded and ready for implementation.`);
    break;
  case "--help":
  case "-h":
  case undefined:
    console.log(HELP_TEXT);
    break;
  default:
    console.error(`Unknown command: ${command}\n\n${HELP_TEXT}`);
    process.exit(1);
}
