// Cucumber adds paths from the command line to these, instead of replacing them.
const hasPaths = process.argv.some((arg) => arg.startsWith("features/"));

export default {
  paths: hasPaths ? [] : ["features/**/*.feature"],
  import: ["steps/**/*.ts"],
  format: ["progress"],
};
