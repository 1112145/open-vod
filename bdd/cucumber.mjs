// Cucumber adds paths from the command line to these, instead of replacing them.
const hasPaths = process.argv.some((arg) => /^features(\/|$)/.test(arg));

export default {
  // A step that ran out of time goes on in the background, and what it opens would keep this
  // process alive for ever.
  forceExit: true,
  paths: hasPaths ? [] : ["features/**/*.feature"],
  import: ["steps/**/*.ts"],
  format: ["progress"],
  // Combined with the tags from the command line.
  tags: "not @planned",
};
