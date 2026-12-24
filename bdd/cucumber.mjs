// Cucumber adds paths from the command line to these, instead of replacing them.
const hasPaths = process.argv.some((arg) => /^features(\/|$)/.test(arg));

export default {
  paths: hasPaths ? [] : ["features/**/*.feature"],
  import: ["steps/**/*.ts"],
  format: ["progress"],
  // Combined with the tags from the command line.
  tags: "not @planned",
};
