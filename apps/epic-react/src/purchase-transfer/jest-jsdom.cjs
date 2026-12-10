const {createRequire} = require('node:module')

// Resolve the environment through this app's Jest 27 dependency chain, not
// through the workspace hoist shared by the apps running newer Jest versions.
const environment = ['jest', 'jest-cli', '@jest/core', 'jest-config'].reduce(
  (load, name) => createRequire(load.resolve(name)),
  require,
)('jest-environment-jsdom')

module.exports = environment
